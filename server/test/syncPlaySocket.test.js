
import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as createSocketClient } from 'socket.io-client';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_syncplay_socket_tests',
  JWT_SECRET: 'syncplay-socket-test-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173'
});

const [
  { app },
  { env },
  { User },
  { UserPreferences },
  { Conversation },
  { Message },
  { Session },
  { SyncPlaySession },
  { default: BlockedUser },
  { initializeSockets }
] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/models/User.js'),
  import('../src/models/UserPreferences.js'),
  import('../src/models/Conversation.js'),
  import('../src/models/Message.js'),
  import('../src/models/Session.js'),
  import('../src/models/SyncPlaySession.js'),
  import('../src/models/BlockedUser.js'),
  import('../src/sockets/index.js')
]);

function sessionIdForUser(userId) {
  const hex = String(userId).slice(-12).padStart(12, '0');
  return `550e8400-e29b-41d4-a716-${hex}`;
}

function createQuery(value) {
  return {
    select() { return this; },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    }
  };
}

function createSessionStore() {
  const documents = new Map();
  const sameId = (left, right) => String(left) === String(right);

  const matches = (document, query) => Object.entries(query).every(([key, value]) => {
    if (key === '$or') return value.some((part) => matches(document, part));

    if (value && typeof value === 'object' && '$gt' in value) {
      return new Date(document[key]).getTime() > new Date(value.$gt).getTime();
    }

    if (value && typeof value === 'object' && '$in' in value) {
      return value.$in.includes(document[key]);
    }

    if (['_id', 'hostId', 'inviteeId', 'conversationId'].includes(key)) {
      return sameId(document[key], value);
    }

    return document[key] === value;
  });

  const asDocument = (document) => document && ({
    ...document,
    toObject() {
      return {
        ...document,
        queue: document.queue.map((item) => ({ ...item })),
        playback: { ...document.playback }
      };
    }
  });

  return {
    async findOne(query) {
      return asDocument(
        [...documents.values()].find((document) => matches(document, query)) ?? null
      );
    },

    async findById(id) {
      return asDocument(documents.get(String(id)) ?? null);
    },

    async create(input) {
      const document = {
        _id: new mongoose.Types.ObjectId(),
        recentCommandIds: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        ...input
      };

      documents.set(String(document._id), document);
      return asDocument(document);
    },

    async updateOne(filter, update) {
      const document = [...documents.values()].find((item) => matches(item, filter));

      if (!document) return { modifiedCount: 0 };

      Object.assign(document, update.$set ?? {});

      for (const [key, increment] of Object.entries(update.$inc ?? {})) {
        document[key] += increment;
      }

      return { modifiedCount: 1 };
    },

    async findOneAndUpdate(filter, update) {
      const document = [...documents.values()].find((item) => matches(item, filter));

      if (!document) return null;

      Object.assign(document, update.$set ?? {});

      for (const [key, increment] of Object.entries(update.$inc ?? {})) {
        document[key] += increment;
      }

      for (const [key, value] of Object.entries(update.$push ?? {})) {
        const current = document[key] ?? [];
        current.push(...(value.$each ?? [value]));

        if (Number.isInteger(value.$slice) && value.$slice < 0) {
          current.splice(0, current.length + value.$slice);
        }

        document[key] = current;
      }

      document.updatedAt = new Date();
      return asDocument(document);
    },

    find(query) {
      let result = [...documents.values()].filter(
        (document) => matches(document, query)
      );

      return {
        sort() {
          result = result.sort(
            (left, right) => right.updatedAt - left.updatedAt
          );
          return this;
        },

        limit(count) {
          result = result.slice(0, count);
          return this;
        },

        then(resolve, reject) {
          return Promise.resolve(result.map(asDocument)).then(resolve, reject);
        }
      };
    }
  };
}

function connectSocket(url, token) {
  return new Promise((resolve, reject) => {
    const socket = createSocketClient(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      extraHeaders: {
        origin: env.clientOrigins[0],
        cookie: `twotalk_token=${token}`
      }
    });

    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Socket connection timed out.'));
    }, 5000);

    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });

    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      socket.close();
      reject(error);
    });
  });
}

function emitWithAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    socket.timeout(5000).emit(event, payload, (timeoutError, response) => {
      if (timeoutError) {
        reject(new Error(`${event} acknowledgement timed out.`));
      } else {
        resolve(response);
      }
    });
  });
}

function waitForEvent(socket, event, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}.`));
    }, 5000);

    const handler = (payload) => {
      if (!predicate(payload)) return;

      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };

    socket.on(event, handler);
  });
}

test(
  'real authenticated sockets deliver invitations and shared state only to conversation participants, then recover after reconnect',
  { timeout: 25_000 },
  async (t) => {
    const originalMethods = {
      userFindById: User.findById,
      userUpdateOne: User.updateOne,
      preferencesFindOne: UserPreferences.findOne,
      conversationFind: Conversation.find,
      conversationFindOne: Conversation.findOne,
      conversationFindById: Conversation.findById,
      conversationUpdateOne: Conversation.updateOne,
      messageFind: Message.find,
      messageFindById: Message.findById,
      messageFindOneAndUpdate: Message.findOneAndUpdate,
      messageUpdateMany: Message.updateMany,
      authSessionFindOne: Session.findOne,
      blockedUserExists: BlockedUser.exists,
      sessionFindOne: SyncPlaySession.findOne,
      sessionFindById: SyncPlaySession.findById,
      sessionCreate: SyncPlaySession.create,
      sessionUpdateOne: SyncPlaySession.updateOne,
      sessionFindOneAndUpdate: SyncPlaySession.findOneAndUpdate,
      sessionFind: SyncPlaySession.find
    };

    const hostId = new mongoose.Types.ObjectId();
    const inviteeId = new mongoose.Types.ObjectId();
    const outsiderId = new mongoose.Types.ObjectId();
    const conversationId = new mongoose.Types.ObjectId();

    const callMessages = new Map();

    const users = new Map(
      [hostId, inviteeId, outsiderId].map((id) => [
        String(id),
        {
          _id: id,
          username: 'syncplay-user',
          displayName: 'SyncPlay User',
          profilePicture: '',
          isOnline: false,
          lastSeen: null
        }
      ])
    );

    const conversation = {
      _id: conversationId,
      participants: [hostId, inviteeId],
      historyCutoffs: new Map(),
      bothHistoryCutoff: null,
      lastMessage: null,
      lastMessageAt: null
    };

    const sessionStore = createSessionStore();
    const sockets = [];

    let socketServer;
    let httpServer;

    // Session authentication mock
    Session.findOne = async (filter) => {
      const expectedSessionId = sessionIdForUser(String(filter.userId));

      if (
        filter.sessionId === expectedSessionId
        && filter.revokedAt === null
        && filter.expiresAt?.$gt instanceof Date
      ) {
        return {
          sessionId: expectedSessionId,
          userId: filter.userId,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          lastActiveAt: new Date()
        };
      }

      return null;
    };

    // Blocking service mock: test users are not blocking each other.
    BlockedUser.exists = async () => null;

    User.findById = (id) => createQuery(users.get(String(id)) ?? null);
    User.updateOne = async () => ({
      acknowledged: true,
      modifiedCount: 1
    });

    UserPreferences.findOne = () => ({
      select() {
        return this;
      },
      lean() {
        return Promise.resolve(null);
      }
    });

    Conversation.find = () => ({
      select: async () => []
    });

    Conversation.findOne = async (query) => (
      String(query._id) === String(conversationId)
      && conversation.participants.some(
        (id) => String(id) === String(query.participants)
      )
        ? conversation
        : null
    );

    Conversation.findById = () => createQuery(conversation);

    Conversation.updateOne = async () => ({
      acknowledged: true,
      modifiedCount: 1
    });

    Message.find = () => ({
      select: async () => []
    });

    Message.findById = (id) => createQuery(
      [...callMessages.values()].find(
        (message) => String(message._id) === String(id)
      ) ?? null
    );

    Message.findOneAndUpdate = async (filter, update) => {
      let message = [...callMessages.values()].find(
        (item) => item.callId === filter.callId
      );

      if (!message) {
        message = {
          _id: new mongoose.Types.ObjectId(),
          ...update.$setOnInsert,
          status: 'sent',
          reactions: [],
          hiddenFor: [],
          deletedForBothAt: null,
          updatedAt: new Date()
        };

        callMessages.set(String(message._id), message);
      }

      return message;
    };

    Message.updateMany = async () => ({
      acknowledged: true,
      modifiedCount: 0
    });

    for (const method of [
      'findOne',
      'findById',
      'create',
      'updateOne',
      'findOneAndUpdate',
      'find'
    ]) {
      SyncPlaySession[method] = sessionStore[method].bind(sessionStore);
    }

    httpServer = http.createServer(app);
    socketServer = initializeSockets(httpServer);

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });

    const url = `http://127.0.0.1:${httpServer.address().port}`;

    const tokenFor = (id) => jwt.sign(
      {
        sub: String(id),
        sid: sessionIdForUser(String(id))
      },
      env.JWT_SECRET,
      {
        algorithm: 'HS256',
        expiresIn: '5m'
      }
    );

    const connect = async (id) => {
      const socket = await connectSocket(url, tokenFor(id));
      sockets.push(socket);
      return socket;
    };

    t.after(async () => {
      sockets.forEach((socket) => socket.close());

      await new Promise((resolve) => socketServer.close(resolve));

      if (httpServer.listening) {
        await new Promise((resolve) => httpServer.close(resolve));
      }

      await new Promise((resolve) => setTimeout(resolve, 25));

      User.findById = originalMethods.userFindById;
      User.updateOne = originalMethods.userUpdateOne;
      UserPreferences.findOne = originalMethods.preferencesFindOne;

      Conversation.find = originalMethods.conversationFind;
      Conversation.findOne = originalMethods.conversationFindOne;
      Conversation.findById = originalMethods.conversationFindById;
      Conversation.updateOne = originalMethods.conversationUpdateOne;

      Message.find = originalMethods.messageFind;
      Message.findById = originalMethods.messageFindById;
      Message.findOneAndUpdate = originalMethods.messageFindOneAndUpdate;
      Message.updateMany = originalMethods.messageUpdateMany;

      Session.findOne = originalMethods.authSessionFindOne;
      BlockedUser.exists = originalMethods.blockedUserExists;

      SyncPlaySession.findOne = originalMethods.sessionFindOne;
      SyncPlaySession.findById = originalMethods.sessionFindById;
      SyncPlaySession.create = originalMethods.sessionCreate;
      SyncPlaySession.updateOne = originalMethods.sessionUpdateOne;
      SyncPlaySession.findOneAndUpdate = originalMethods.sessionFindOneAndUpdate;
      SyncPlaySession.find = originalMethods.sessionFind;
    });

    const host = await connect(hostId);
    const invitee = await connect(inviteeId);
    const outsider = await connect(outsiderId);

    let outsiderSyncEvents = 0;

    outsider.on('syncplay:state', () => {
      outsiderSyncEvents += 1;
    });

    outsider.on('syncplay:invitation', () => {
      outsiderSyncEvents += 1;
    });

    for (const socket of [host, invitee]) {
      const joined = await emitWithAck(socket, 'join_conversation', {
        conversationId: String(conversationId)
      });

      assert.equal(joined.ok, true);
    }

    const outsiderJoin = await emitWithAck(
      outsider,
      'join_conversation',
      { conversationId: String(conversationId) }
    );

    assert.equal(outsiderJoin.error, 'Conversation access denied.');

    const invitationEvent = waitForEvent(invitee, 'syncplay:invitation');

    const hostInvitationState = waitForEvent(
      host,
      'syncplay:state',
      (state) => state.status === 'invited'
    );

    const invitation = await emitWithAck(host, 'syncplay:invite', {
      conversationId: String(conversationId),
      requestId: '26a3465c-1474-4a63-9921-785fe587cba1'
    });

    const [delivered, hostPending] = await Promise.all([
      invitationEvent,
      hostInvitationState
    ]);

    assert.equal(invitation.ok, true);
    assert.equal(delivered.inviteeId, String(inviteeId));
    assert.equal(hostPending.sessionId, invitation.session.sessionId);
    assert.equal(outsiderSyncEvents, 0);

    const unauthorizedAccept = await emitWithAck(
      outsider,
      'syncplay:accept',
      { sessionId: invitation.session.sessionId }
    );

    assert.equal(unauthorizedAccept.code, 'SESSION_NOT_FOUND');

    const hostAcceptedState = waitForEvent(
      host,
      'syncplay:state',
      (state) => state.status === 'active'
    );

    const inviteeAcceptedState = waitForEvent(
      invitee,
      'syncplay:state',
      (state) => state.status === 'active'
    );

    const accepted = await emitWithAck(invitee, 'syncplay:accept', {
      sessionId: invitation.session.sessionId
    });

    const [hostActive, inviteeActive] = await Promise.all([
      hostAcceptedState,
      inviteeAcceptedState
    ]);

    assert.equal(accepted.ok, true);
    assert.equal(hostActive.sequence, inviteeActive.sequence);

    const queueItem = {
      itemId: '4c3a5952-b4d0-41e7-a87d-f442a0401951',
      providerId: 'licensed-provider',
      providerTrackId: 'track-42',
      title: 'Test track',
      artist: 'Test artist',
      album: '',
      artworkUrl: '',
      durationMs: 180_000
    };

    const hostQueueState = waitForEvent(
      host,
      'syncplay:state',
      (state) => state.queue.length === 1
    );

    const inviteeQueueState = waitForEvent(
      invitee,
      'syncplay:state',
      (state) => state.queue.length === 1
    );

    const queued = await emitWithAck(invitee, 'syncplay:queue', {
      sessionId: accepted.session.sessionId,
      commandId: '8da55123-9d8c-4c06-b1b4-7fa9d93ed5a1',
      expectedSequence: accepted.session.sequence,
      action: 'add',
      item: queueItem
    });

    const [hostQueue, inviteeQueue] = await Promise.all([
      hostQueueState,
      inviteeQueueState
    ]);

    assert.equal(queued.ok, true);
    assert.equal(hostQueue.queue[0].providerTrackId, 'track-42');
    assert.equal(inviteeQueue.sequence, hostQueue.sequence);

    const reconnectedInvitee = await connect(inviteeId);

    const recovered = await emitWithAck(
      reconnectedInvitee,
      'syncplay:resync',
      { clientSentAt: Date.now() }
    );

    assert.equal(recovered.ok, true);
    assert.equal(recovered.sessions[0].sessionId, accepted.session.sessionId);
    assert.equal(recovered.sessions[0].sequence, queued.session.sequence);
    assert.equal(recovered.sessions[0].queue[0].providerTrackId, 'track-42');
    assert.equal(outsiderSyncEvents, 0);

    const incomingCall = waitForEvent(reconnectedInvitee, 'call:incoming');

    const call = await emitWithAck(host, 'call:initiate', {
      requestId: '4a0fca2f-83d9-4c7f-8396-31e6cc5bece5',
      type: 'video'
    });

    const incoming = await incomingCall;

    assert.equal(call.ok, true);
    assert.equal(incoming.callId, call.callId);
    assert.equal(incoming.type, 'video');

    const callAccepted = waitForEvent(host, 'call:accept');

    const acceptResult = await emitWithAck(
      reconnectedInvitee,
      'call:accept',
      { callId: call.callId }
    );

    assert.equal(acceptResult.ok, true);
    assert.equal((await callAccepted).callId, call.callId);

    const receivedOffer = waitForEvent(reconnectedInvitee, 'call:offer');

    const offerResult = await emitWithAck(host, 'call:offer', {
      callId: call.callId,
      description: {
        type: 'offer',
        sdp: 'v=0'
      }
    });

    assert.equal(offerResult.ok, true);
    assert.equal((await receivedOffer).description.sdp, 'v=0');

    const hostCallEnded = waitForEvent(host, 'call:end');
    const inviteeCallEnded = waitForEvent(reconnectedInvitee, 'call:end');

    const endResult = await emitWithAck(host, 'call:end', {
      callId: call.callId,
      reason: 'user-ended'
    });

    assert.equal(endResult.ok, true);
    assert.equal((await hostCallEnded).status, 'cancelled');
    assert.equal((await inviteeCallEnded).status, 'cancelled');
  }
);
