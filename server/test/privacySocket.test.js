import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as createSocketClient } from 'socket.io-client';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_privacy_socket_tests',
  JWT_SECRET: 'privacy-socket-test-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173'
});

const [{ app }, { env }, { User }, { UserPreferences }, { Conversation }, { Message }, sockets, privacy] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/models/User.js'),
  import('../src/models/UserPreferences.js'),
  import('../src/models/Conversation.js'),
  import('../src/models/Message.js'),
  import('../src/sockets/index.js'),
  import('../src/services/privacy.js')
]);
const { Session } = await import('../src/models/Session.js');
function sessionIdForUser(userId) {
  return `550e8400-e29b-41d4-a716-${userId.slice(-12)}`;
}
function waitForEvent(socket, event) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for ${event}.`));
    }, 3000);
    const handler = (payload) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

function connectSocket(url, userId) {
const token = jwt.sign(
  { sub: userId, sid: sessionIdForUser(userId) },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);
  const socket = createSocketClient(url, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    withCredentials: true,
    extraHeaders: {
      origin: env.clientOrigins[0],
      cookie: `twotalk_token=${token}`
    }
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Socket connection timed out.'));
    }, 3000);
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

test('presence broadcasts and live privacy changes never disclose hidden online or last-seen values', { timeout: 15_000 }, async (t) => {
  const originals = {
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    userUpdateOne: User.updateOne,
    preferencesFind: UserPreferences.find,
    preferencesFindOne: UserPreferences.findOne,
    conversationFind: Conversation.find,
    conversationFindOne: Conversation.findOne,
    messageFind: Message.find,
    messageUpdateMany: Message.updateMany
  };
  const aliceId = new mongoose.Types.ObjectId().toString();
  const bobId = new mongoose.Types.ObjectId().toString();
  Session.findOne = async (filter) => {
  const expectedSessionId = sessionIdForUser(String(filter.userId));

  if (
    filter.sessionId === expectedSessionId
    && filter.revokedAt === null
    && filter.expiresAt?.$gt instanceof Date
  ) {
    return {
      sessionId: expectedSessionId,
      userId: String(filter.userId),
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      lastActiveAt: new Date()
    };
  }

  return null;
};
  const conversationId = new mongoose.Types.ObjectId().toString();
  const users = new Map([
    [aliceId, { _id: aliceId, username: 'alice', displayName: 'Alice', profilePicture: 'photo', isOnline: false, lastSeen: null }],
    [bobId, { _id: bobId, username: 'bob', displayName: 'Bob', profilePicture: '', isOnline: false, lastSeen: null }]
  ]);
  const conversation = { _id: conversationId, participants: [aliceId, bobId] };
  const preferenceDocuments = [];

  User.findById = (id) => ({
    select() { return this; },
    then(resolve, reject) {
      return Promise.resolve(users.get(String(id)) ?? null).then(resolve, reject);
    }
  });
  User.updateOne = async (filter, update) => {
    Object.assign(users.get(String(filter._id)), update.$set);
    return { acknowledged: true, modifiedCount: 1 };
  };
  UserPreferences.find = (filter) => ({
    select() { return this; },
    lean: async () => preferenceDocuments.filter((document) => (
      filter.user.$in.map(String).includes(String(document.user))
    ))
  });
  UserPreferences.findOne = (filter) => ({
    select() { return this; },
    lean: async () => preferenceDocuments.find((document) => String(document.user) === String(filter.user)) ?? null
  });
  Conversation.find = () => ({ select: async () => [conversation] });
  Conversation.findOne = async (filter) => (
    String(filter._id) === conversationId
      && conversation.participants.some((id) => id === String(filter.participants))
      ? conversation
      : null
  );
  Message.find = () => ({ select: async () => [] });
  Message.updateMany = async () => ({ acknowledged: true, modifiedCount: 0 });

  const httpServer = http.createServer(app);
  const socketServer = sockets.initializeSockets(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${httpServer.address().port}`;
  const clients = [];
  t.after(async () => {
    Session.findOne = originals.sessionFindOne;
    clients.forEach((socket) => socket.close());
    await new Promise((resolve) => socketServer.close(resolve));
    if (httpServer.listening) await new Promise((resolve) => httpServer.close(resolve));
    User.findById = originals.userFindById;
    User.updateOne = originals.userUpdateOne;
    UserPreferences.find = originals.preferencesFind;
    UserPreferences.findOne = originals.preferencesFindOne;
    Conversation.find = originals.conversationFind;
    Conversation.findOne = originals.conversationFindOne;
    Message.find = originals.messageFind;
    Message.updateMany = originals.messageUpdateMany;
  });

  const bob = await connectSocket(url, bobId);
  clients.push(bob);
  const visiblePresence = waitForEvent(bob, 'user_presence_updated');
  const alice = await connectSocket(url, aliceId);
  clients.push(alice);
  const visible = await visiblePresence;
  assert.equal(visible.userId, aliceId);
  assert.equal(visible.isOnline, true);

  preferenceDocuments.push({
    user: aliceId,
    privacy: {
      ...privacy.DEFAULT_PRIVACY,
      onlineVisibility: 'nobody',
      lastSeenVisibility: 'nobody',
      profilePhotoVisibility: 'nobody'
    },
    revision: 2,
    schemaVersion: 1
  });
  const hiddenPresence = waitForEvent(bob, 'user_presence_updated');
  const profileRefresh = waitForEvent(bob, 'user_profile_updated');
  await sockets.emitPrivacyUpdateForUser(aliceId);
  const hidden = await hiddenPresence;
  await profileRefresh;
  assert.equal(hidden.userId, aliceId);
  assert.equal(hidden.isOnline, null);
  assert.equal(hidden.lastSeen, null);

  const offlinePresence = waitForEvent(bob, 'user_presence_updated');
  alice.disconnect();
  const offline = await offlinePresence;
  assert.equal(offline.isOnline, null);
  assert.equal(offline.lastSeen, null);

  const reconnectedPresence = waitForEvent(bob, 'user_presence_updated');
  const reconnectedAlice = await connectSocket(url, aliceId);
  clients.push(reconnectedAlice);
  const reconnected = await reconnectedPresence;
  assert.equal(reconnected.isOnline, null);
  assert.equal(reconnected.lastSeen, null);

  preferenceDocuments.push({
    user: bobId,
    privacy: {
      ...privacy.DEFAULT_PRIVACY,
      onlineVisibility: 'contacts',
      lastSeenVisibility: 'contacts'
    },
    revision: 1,
    schemaVersion: 1
  });
  const joinedPresence = waitForEvent(reconnectedAlice, 'user_presence_updated');
  const joined = await new Promise((resolve) => {
    reconnectedAlice.timeout(3000).emit(
      'join_conversation',
      { conversationId },
      (error, response) => resolve({ error, response })
    );
  });
  assert.equal(Boolean(joined.error), false);
  assert.equal(joined.response.ok, true);
  const joinedState = await joinedPresence;
  assert.equal(joinedState.userId, bobId);
  assert.equal(joinedState.isOnline, null);
  assert.equal(joinedState.lastSeen, null);
});
