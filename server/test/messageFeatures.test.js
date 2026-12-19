const { Session } = await import('../src/models/Session.js');
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { io as createSocketClient } from 'socket.io-client';

const { default: BlockedUser } = await import('../src/models/BlockedUser.js');

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_message_feature_tests',
  JWT_SECRET: 'message-feature-test-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173'
});

const [{ app }, { env }, { User }, { UserPreferences }, { Conversation }, { Message }, { assertReplyTarget, serializeMessage, serializeMessageWithReply }, { sendSchema, initializeSockets }] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/models/User.js'),
  import('../src/models/UserPreferences.js'),
  import('../src/models/Conversation.js'),
  import('../src/models/Message.js'),
  import('../src/services/messages.js'),
  import('../src/sockets/index.js')
]);

const authorId = '64b000000000000000000001';
const participantId = '64b000000000000000000002';
const outsiderId = '64b000000000000000000003';
const conversationId = '64b000000000000000000010';
const messageId = '64b000000000000000000020';
const replyId = '64b000000000000000000021';

function installRouteFixture(t, {
  authenticatedUserId = authorId,
  ownerId = authorId,
  messageConversationId = conversationId,
  deletedForBothAt = null
} = {}) {
  const originals = {
    userFindById: User.findById,
    preferencesFindOne: UserPreferences.findOne,
    conversationFindOne: Conversation.findOne,
    conversationFindById: Conversation.findById,
    messageFindById: Message.findById,
    sessionFindOne: Session.findOne,
    messageFindOneAndUpdate: Message.findOneAndUpdate
  };
  const conversation = {
    _id: conversationId,
    participants: [authorId, participantId],
    historyCutoffs: new Map(),
    bothHistoryCutoff: null
  };
  const createdAt = new Date('2025-01-02T03:04:05.000Z');
  const target = {
    _id: messageId,
    conversationId: messageConversationId,
    senderId: ownerId,
    type: 'text',
    text: 'Original text',
    imageUrl: '',
    status: 'read',
    reactions: [],
    hiddenFor: [],
    deletedForBothAt,
    isEdited: false,
    editedAt: null,
    clientMessageId: 'original-client-id',
    createdAt,
    updatedAt: createdAt
  };
  const state = { target, updateFilter: null, update: null, updateCount: 0 };

  User.findById = async (id) => ({ _id: String(id) });
  const sessionId = `550e8400-e29b-41d4-a716-${authenticatedUserId.slice(-12)}`;

Session.findOne = async (filter) => {
  if (
    filter.sessionId === sessionId
    && String(filter.userId) === authenticatedUserId
    && filter.revokedAt === null
    && filter.expiresAt?.$gt instanceof Date
  ) {
    return {
      sessionId,
      userId: authenticatedUserId,
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      lastActiveAt: new Date()
    };
  }

  return null;
};
  UserPreferences.findOne = () => ({
    select() { return this; },
    lean: async () => null
  });
  Conversation.findOne = async (query) => (
    String(query._id) === String(conversation._id)
      && conversation.participants.some((id) => String(id) === String(query.participants))
      ? conversation
      : null
  );
  Conversation.findById = (id) => ({
    select: async () => String(id) === String(conversation._id) ? conversation : null
  });
  Message.findById = (id) => ({
    select: async () => String(id) === String(state.target._id) ? state.target : null
  });
  Message.findOneAndUpdate = async (filter, update) => {
    state.updateCount += 1;
    state.updateFilter = filter;
    state.update = update;
    if (String(filter.senderId) !== String(state.target.senderId)
      || filter.deletedForBothAt !== null
      || state.target.deletedForBothAt) return null;
    return { ...state.target, ...update.$set };
  };

  t.after(() => {
    User.findById = originals.userFindById;
    UserPreferences.findOne = originals.preferencesFindOne;
    Conversation.findOne = originals.conversationFindOne;
    Conversation.findById = originals.conversationFindById;
    Message.findById = originals.messageFindById;
    Message.findOneAndUpdate = originals.messageFindOneAndUpdate;
    Session.findOne = originals.sessionFindOne;
    Session.findOne = originals.sessionFindOne;
  });

  const server = app.listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const token = jwt.sign(
  { sub: authenticatedUserId, sid: sessionId },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);

  async function patch(id, text) {
    return fetch(`http://127.0.0.1:${server.address().port}/api/messages/${id}`, {
      method: 'PATCH',
      headers: {
        Origin: env.clientOrigins[0],
        Cookie: `twotalk_token=${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ text })
    });
  }

  return { patch, state, conversation, target };
}

function installReplyRouteFixture(t, { authenticatedUserId = authorId, targetConversationId = conversationId } = {}) {
  const originals = {
    userFindById: User.findById,
    conversationFindOne: Conversation.findOne,
    conversationFindById: Conversation.findById,
    conversationUpdateOne: Conversation.updateOne,
    messageFindOne: Message.findOne,
    messageCreate: Message.create,
    sessionFindOne: Session.findOne,
    messagePopulate: Message.populate,
    blockedUserExists: BlockedUser.exists,
  };


  const conversation = {
    _id: conversationId,
    participants: [authorId, participantId],
    historyCutoffs: new Map(),
    bothHistoryCutoff: null
  };
  const replyTarget = {
    _id: replyId,
    conversationId: targetConversationId,
    senderId: participantId,
    type: 'text',
    text: 'Original message',
    deletedForBothAt: null,
    hiddenFor: [],
    createdAt: new Date('2025-01-02T03:04:05.000Z')
  };
  const state = { createdMessage: null, storedReplyTo: null };
  BlockedUser.exists = async () => null;
  const sessionId = `550e8400-e29b-41d4-a716-${authenticatedUserId.slice(-12)}`;

Session.findOne = async (filter) => {
  if (
    filter.sessionId === sessionId
    && String(filter.userId) === authenticatedUserId
    && filter.revokedAt === null
    && filter.expiresAt?.$gt instanceof Date
  ) {
    return {
      sessionId,
      userId: authenticatedUserId,
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      lastActiveAt: new Date()
    };
  }

  return null;
};
  User.findById = async (id) => ({ _id: String(id) });
  Conversation.findOne = async (query) => (
    String(query._id) === conversationId
      && conversation.participants.some((id) => String(id) === String(query.participants))
      ? conversation
      : null
  );
  Conversation.findById = (id) => ({
    select: async () => String(id) === conversationId ? conversation : null
  });
  Conversation.updateOne = async () => ({ acknowledged: true, modifiedCount: 1 });
  Message.findOne = (query) => {
    if (query._id) {
      return {
        select: async () => (
          String(query._id) === replyId && String(query.conversationId) === String(replyTarget.conversationId)
            ? replyTarget
            : null
        )
      };
    }
    return Promise.resolve(null);
  };
  Message.create = async (input) => {
    state.createdMessage = {
      ...input,
      _id: messageId,
      reactions: [],
      hiddenFor: [],
      deletedForBothAt: null,
      isEdited: false,
      editedAt: null,
      updatedAt: input.createdAt
    };
    state.storedReplyTo = String(input.replyTo);
    return state.createdMessage;
  };
  Message.populate = async (message) => {
    message.replyTo = replyTarget;
    return message;
  };

  t.after(() => {
    User.findById = originals.userFindById;
    Conversation.findOne = originals.conversationFindOne;
    Conversation.findById = originals.conversationFindById;
    Conversation.updateOne = originals.conversationUpdateOne;
    Message.findOne = originals.messageFindOne;
    Message.create = originals.messageCreate;
    Message.populate = originals.messagePopulate;
    Session.findOne = originals.sessionFindOne;
    BlockedUser.exists = originals.blockedUserExists;
  });
  const server = app.listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const token = jwt.sign(
  { sub: authenticatedUserId, sid: sessionId },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);

  async function post() {
    return fetch(`http://127.0.0.1:${server.address().port}/api/messages`, {
      method: 'POST',
      headers: {
        Origin: env.clientOrigins[0],
        Cookie: `twotalk_token=${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        conversationId,
        type: 'text',
        text: 'My reply',
        replyTo: replyId,
        clientMessageId: 'reply-client-id'
      })
    });
  }
  return { post, state };
}

test('message edits persist content and edit metadata without changing message identity or creation time', async (t) => {
  const { patch, state, target } = installRouteFixture(t);
  const response = await patch(messageId, '  Updated text  ');
  const { message } = await response.json();

  assert.equal(response.status, 200);
  assert.equal(message._id, messageId);
  assert.equal(message.text, 'Updated text');
  assert.equal(message.isEdited, true);
  assert.ok(message.editedAt);
  assert.equal(new Date(message.createdAt).toISOString(), target.createdAt.toISOString());
  assert.equal(state.updateCount, 1);
  assert.equal(String(state.updateFilter.senderId), authorId);
  assert.equal(state.update.$set.text, 'Updated text');
  assert.equal(state.update.$set.isEdited, true);
});

test('another participant cannot edit the author’s message', async (t) => {
  const { patch, state } = installRouteFixture(t, { authenticatedUserId: participantId });
  const response = await patch(messageId, 'Unauthorized edit');

  assert.equal(response.status, 403);
  assert.equal(state.updateCount, 0);
});

test('message edits reject invalid IDs, blank content, deleted messages, and nonparticipants', async (t) => {
  const fixture = installRouteFixture(t);
  const invalidIdResponse = await fixture.patch('not-an-id', 'Valid text');
  assert.equal(invalidIdResponse.status, 400);
  const blankResponse = await fixture.patch(messageId, '   ');
  assert.equal(blankResponse.status, 400);
  const tooLongResponse = await fixture.patch(messageId, 'x'.repeat(5001));
  assert.equal(tooLongResponse.status, 400);
  assert.equal(fixture.state.updateCount, 0);

  const deletedFixture = installRouteFixture(t, { deletedForBothAt: new Date() });
  const deletedResponse = await deletedFixture.patch(messageId, 'Updated text');
  assert.equal(deletedResponse.status, 404);
  assert.equal(deletedFixture.state.updateCount, 0);

  const outsiderFixture = installRouteFixture(t, { authenticatedUserId: outsiderId });
  const outsiderResponse = await outsiderFixture.patch(messageId, 'Updated text');
  assert.equal(outsiderResponse.status, 404);
  assert.equal(outsiderFixture.state.updateCount, 0);
});

test('message edits reject messages from another conversation', async (t) => {
  const { patch, state } = installRouteFixture(t, {
    messageConversationId: '64b000000000000000000099'
  });
  const response = await patch(messageId, 'Updated text');

  assert.equal(response.status, 404);
  assert.equal(state.updateCount, 0);
});

test('reply references are constrained to visible messages in the same conversation', async (t) => {
  const originalFindOne = Message.findOne;
  let query;
  t.after(() => { Message.findOne = originalFindOne; });
  Message.findOne = (value) => {
    query = value;
    return { select: async () => ({ _id: replyId }) };
  };

  const conversation = { _id: conversationId, historyCutoffs: new Map(), bothHistoryCutoff: null };
  const result = await assertReplyTarget(conversation, authorId, replyId);
  assert.equal(String(result._id), replyId);
  assert.equal(String(query.conversationId), conversationId);
  assert.equal(String(query._id), replyId);
  assert.equal(query.deletedForBothAt, null);
  assert.deepEqual(query.hiddenFor, { $ne: authorId });

  Message.findOne = () => ({ select: async () => ({ _id: replyId, type: 'call' }) });
  await assert.rejects(assertReplyTarget(conversation, authorId, replyId), (error) => error.status === 400);
  Message.findOne = () => ({ select: async () => null });
  await assert.rejects(assertReplyTarget(conversation, authorId, replyId), (error) => error.status === 404);
});

test('reply creation persists the original message reference and rejects a cross-conversation target', async (t) => {
  const validFixture = installReplyRouteFixture(t);
  const validResponse = await validFixture.post();
  const { message } = await validResponse.json();
  assert.equal(validResponse.status, 201);
  assert.equal(validFixture.state.storedReplyTo, replyId);
  assert.equal(message.replyTo._id, replyId);
  assert.equal(message.replyTo.text, 'Original message');

  const foreignFixture = installReplyRouteFixture(t, {
    targetConversationId: '64b000000000000000000099'
  });
  const foreignResponse = await foreignFixture.post();
  assert.equal(foreignResponse.status, 404);
  assert.equal(foreignFixture.state.createdMessage, null);

  const nonparticipantFixture = installReplyRouteFixture(t, { authenticatedUserId: outsiderId });
  const nonparticipantResponse = await nonparticipantFixture.post();
  assert.equal(nonparticipantResponse.status, 404);
  assert.equal(nonparticipantFixture.state.createdMessage, null);
});

test('reply serialization exposes a reference and a deleted-original placeholder state', () => {
  const serialized = serializeMessage({
    _id: messageId,
    conversationId,
    senderId: authorId,
    replyTo: {
      _id: replyId,
      senderId: participantId,
      type: 'image',
      text: '',
      deletedForBothAt: new Date()
    },
    type: 'text',
    text: 'Reply',
    reactions: [],
    createdAt: new Date(),
    updatedAt: new Date()
  });

  assert.deepEqual(serialized.replyTo, {
    _id: replyId,
    senderId: participantId,
    type: 'image',
    text: '',
    deleted: true
  });
});

test('reply serialization hides an original message deleted only for the current participant', async () => {
  const original = {
    _id: replyId,
    senderId: participantId,
    type: 'text',
    text: 'Private original',
    deletedForBothAt: null,
    hiddenFor: [authorId],
    createdAt: new Date('2025-01-01T00:00:00.000Z')
  };
  const serialized = await serializeMessageWithReply({
    _id: messageId,
    conversationId,
    senderId: authorId,
    replyTo: original,
    type: 'text',
    text: 'Reply',
    reactions: [],
    createdAt: new Date(),
    updatedAt: new Date()
  }, authorId, { _id: conversationId, historyCutoffs: new Map(), bothHistoryCutoff: null });

  assert.deepEqual(serialized.replyTo, { _id: replyId, deleted: true });
});

test('Socket.IO message schema accepts reply references but rejects client sender identity', () => {
  const valid = {
    conversationId,
    type: 'text',
    text: 'Reply',
    replyTo: replyId,
    clientMessageId: 'client-message-id'
  };
  assert.equal(sendSchema.safeParse(valid).success, true);
  assert.equal(sendSchema.safeParse({ ...valid, senderId: outsiderId }).success, false);
  assert.equal(sendSchema.safeParse({ ...valid, replyTo: 'invalid' }).success, false);
});

test('message edits reach authorized participant devices and have no Socket.IO edit bypass', { timeout: 15_000 }, async (t) => {
  const originals = {
    userFindById: User.findById,
    userUpdateOne: User.updateOne,
    preferencesFindOne: UserPreferences.findOne,
    conversationFind: Conversation.find,
    conversationFindOne: Conversation.findOne,
    conversationFindById: Conversation.findById,
    messageFind: Message.find,
    messageFindById: Message.findById,
    messageUpdateMany: Message.updateMany,
    messageFindOneAndUpdate: Message.findOneAndUpdate,
    sessionFindOne: Session.findOne
  };
  const conversation = {
    _id: conversationId,
    participants: [authorId, participantId],
    historyCutoffs: new Map(),
    bothHistoryCutoff: null
  };
  function sessionIdForUser(userId) {
  return `550e8400-e29b-41d4-a716-${userId.slice(-12)}`;
}
  const createdAt = new Date('2025-01-02T03:04:05.000Z');
  const target = {
    _id: messageId,
    conversationId,
    senderId: authorId,
    type: 'text',
    text: 'Original text',
    imageUrl: '',
    status: 'read',
    reactions: [],
    hiddenFor: [],
    deletedForBothAt: null,
    isEdited: false,
    editedAt: null,
    clientMessageId: 'original-client-id',
    createdAt,
    updatedAt: createdAt
  };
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


  let updateCount = 0;
  User.findById = (id) => {
    const user = { _id: String(id), isOnline: false };
    return {
      select() { return this; },
      then(resolve, reject) { return Promise.resolve(user).then(resolve, reject); }
    };
  };
  UserPreferences.findOne = () => ({
    select() { return this; },
    lean: async () => null
  });
  User.updateOne = async () => ({ acknowledged: true, modifiedCount: 1 });
  Conversation.find = () => ({ select: async () => [] });
  Conversation.findOne = async (query) => (
    String(query._id) === conversationId
      && conversation.participants.some((id) => String(id) === String(query.participants))
      ? conversation
      : null
  );
  Conversation.findById = (id) => ({
    select: async () => String(id) === conversationId ? conversation : null
  });
  Message.find = () => ({ select: async () => [] });
  Message.findById = (id) => ({
    select: async () => String(id) === messageId ? target : null
  });
  Message.updateMany = async () => ({ acknowledged: true, modifiedCount: 0 });
  Message.findOneAndUpdate = async (_filter, update) => {
    updateCount += 1;
    return { ...target, ...update.$set };
  };

  const httpServer = http.createServer(app);
  const socketServer = initializeSockets(httpServer);
  const sockets = [];
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  t.after(async () => {
    sockets.forEach((socket) => socket.close());
    await new Promise((resolve) => socketServer.close(resolve));
    if (httpServer.listening) await new Promise((resolve) => httpServer.close(resolve));
    User.findById = originals.userFindById;
    User.updateOne = originals.userUpdateOne;
    UserPreferences.findOne = originals.preferencesFindOne;
    Conversation.find = originals.conversationFind;
    Conversation.findOne = originals.conversationFindOne;
    Conversation.findById = originals.conversationFindById;
    Message.find = originals.messageFind;
    Message.findById = originals.messageFindById;
    Message.updateMany = originals.messageUpdateMany;
    Message.findOneAndUpdate = originals.messageFindOneAndUpdate;
  });

  async function connect(userId) {
    const token = jwt.sign(
  { sub: userId, sid: sessionIdForUser(userId) },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);
    const socket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      withCredentials: true,
      extraHeaders: {
        origin: env.clientOrigins[0],
        cookie: `twotalk_token=${token}`
      }
    });
    sockets.push(socket);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Socket connection timed out.')), 3000);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('connect_error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    return socket;
  }

  const authorSocket = await connect(authorId);
  const participantSocket = await connect(participantId);
  const outsiderSocket = await connect(outsiderId);
  outsiderSocket.emit('edit_message', { messageId, text: 'Socket bypass attempt' });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(updateCount, 0);

  let outsiderEventCount = 0;
  outsiderSocket.on('message_edited', () => { outsiderEventCount += 1; });
  const authorizedUpdates = [authorSocket, participantSocket].map((socket) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Authorized socket did not receive the edit.')), 3000);
    socket.once('message_edited', (message) => {
      clearTimeout(timer);
      resolve(message);
    });
  }));
  const token = jwt.sign(
  { sub: authorId, sid: sessionIdForUser(authorId) },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);
  const response = await fetch(`${baseUrl}/api/messages/${messageId}`, {
    method: 'PATCH',
    headers: {
      Origin: env.clientOrigins[0],
      Cookie: `twotalk_token=${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ text: 'Updated for both' })
  });
  assert.equal(response.status, 200);
  const messages = await Promise.all(authorizedUpdates);
  assert.deepEqual(messages.map((message) => message.text), ['Updated for both', 'Updated for both']);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(outsiderEventCount, 0);
});
