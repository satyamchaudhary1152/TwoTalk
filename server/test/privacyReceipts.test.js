import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as createSocketClient } from 'socket.io-client';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_privacy_receipt_tests',
  JWT_SECRET: 'privacy-receipt-test-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173'
});

const [{ app }, { env }, { User }, { UserPreferences }, { Conversation }, { Message }, { initializeSockets }] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/models/User.js'),
  import('../src/models/UserPreferences.js'),
  import('../src/models/Conversation.js'),
  import('../src/models/Message.js'),
  import('../src/sockets/index.js')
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

async function connectSocket(url, userId) {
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

test('read-receipt opt-out updates internal read state but only notifies the reader', { timeout: 15_000 }, async (t) => {
  const originals = {
    sessionFindOne: Session.findOne,
    userFindById: User.findById,
    userUpdateOne: User.updateOne,
    preferenceFind: UserPreferences.find,
    preferenceFindOne: UserPreferences.findOne,
    conversationFind: Conversation.find,
    conversationFindOne: Conversation.findOne,
    messageFindById: Message.findById,
    messageFindOneAndUpdate: Message.findOneAndUpdate,
    messageUpdateMany: Message.updateMany
  };
  const authorId = new mongoose.Types.ObjectId().toString();
  const readerId = new mongoose.Types.ObjectId().toString();
  const conversationId = new mongoose.Types.ObjectId().toString();
  const messageId = new mongoose.Types.ObjectId().toString();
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
  const users = new Map([
    [authorId, { _id: authorId, username: 'author', displayName: 'Author', isOnline: false }],
    [readerId, { _id: readerId, username: 'reader', displayName: 'Reader', isOnline: false }]
  ]);
  const conversation = { _id: conversationId, participants: [authorId, readerId] };
  const message = {
    _id: messageId,
    conversationId,
    senderId: authorId,
    status: 'delivered'
  };
  const readerPreferences = {
    user: readerId,
    privacy: { readReceipts: false },
    revision: 1,
    schemaVersion: 1
  };
  const state = { singleUpdateFilter: null, bulkUpdateFilter: null };

  User.findById = (id) => {
    const user = users.get(String(id)) ?? null;
    return {
      select() { return this; },
      then(resolve, reject) { return Promise.resolve(user).then(resolve, reject); }
    };
  };
  User.updateOne = async (filter, update) => {
    Object.assign(users.get(String(filter._id)), update.$set);
    return { acknowledged: true, modifiedCount: 1 };
  };
  UserPreferences.find = (filter) => ({
    select() { return this; },
    lean: async () => filter.user.$in.map(String).includes(readerId) ? [readerPreferences] : []
  });
  UserPreferences.findOne = (filter) => ({
    select() { return this; },
    lean: async () => String(filter.user) === readerId ? readerPreferences : null
  });
  Conversation.find = () => ({ select: async () => [conversation] });
  Conversation.findOne = async (filter) => (
    String(filter._id) === conversationId
      && conversation.participants.includes(String(filter.participants))
      ? conversation
      : null
  );
  Message.findById = (id) => ({
    select: async () => String(id) === messageId ? message : null
  });
  Message.findOneAndUpdate = async (filter, update) => {
    state.singleUpdateFilter = filter;
    Object.assign(message, update.$set);
    return message;
  };
  Message.updateMany = async (filter, update) => {
    state.bulkUpdateFilter = filter;
    Object.assign(message, update.$set);
    return { acknowledged: true, modifiedCount: 1 };
  };

  const httpServer = http.createServer(app);
  const socketServer = initializeSockets(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  const clients = [];
  t.after(async () => {
    Session.findOne = originals.sessionFindOne;
    clients.forEach((socket) => socket.close());
    await new Promise((resolve) => socketServer.close(resolve));
    if (httpServer.listening) await new Promise((resolve) => httpServer.close(resolve));
    User.findById = originals.userFindById;
    User.updateOne = originals.userUpdateOne;
    UserPreferences.find = originals.preferenceFind;
    UserPreferences.findOne = originals.preferenceFindOne;
    Conversation.find = originals.conversationFind;
    Conversation.findOne = originals.conversationFindOne;
    Message.findById = originals.messageFindById;
    Message.findOneAndUpdate = originals.messageFindOneAndUpdate;
    Message.updateMany = originals.messageUpdateMany;
  });

  const author = await connectSocket(baseUrl, authorId);
  const reader = await connectSocket(baseUrl, readerId);
  clients.push(author, reader);
  let senderReceiptCount = 0;
  author.on('message_read', () => { senderReceiptCount += 1; });
  author.on('conversation_read', () => { senderReceiptCount += 1; });

  const token = jwt.sign(
  { sub: readerId, sid: sessionIdForUser(readerId) },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);
  const patchRead = (path) => fetch(`${baseUrl}/api${path}`, {
    method: 'PATCH',
    headers: {
      Origin: env.clientOrigins[0],
      Cookie: `twotalk_token=${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ readerId: authorId })
  });

  const readerMessageReceipt = waitForEvent(reader, 'message_read');
  const messageResponse = await patchRead(`/messages/${messageId}/read`);
  const messagePayload = await messageResponse.json();
  assert.equal(messageResponse.status, 200);
  assert.equal(messagePayload.readerId, readerId);
  assert.equal(messagePayload.status, 'read');
  assert.equal(message.status, 'read');
  assert.equal(state.singleUpdateFilter.senderId.$ne, readerId);
  assert.equal((await readerMessageReceipt).readerId, readerId);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(senderReceiptCount, 0);

  message.status = 'delivered';
  const readerConversationReceipt = waitForEvent(reader, 'conversation_read');
  const conversationResponse = await patchRead(`/conversations/${conversationId}/read`);
  const conversationPayload = await conversationResponse.json();
  assert.equal(conversationResponse.status, 200);
  assert.equal(conversationPayload.readerId, readerId);
  assert.equal(conversationPayload.markedCount, 1);
  assert.equal(message.status, 'read');
  assert.equal(state.bulkUpdateFilter.senderId.$ne, readerId);
  assert.equal((await readerConversationReceipt).markedCount, 1);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(senderReceiptCount, 0);

  readerPreferences.privacy.readReceipts = true;
  message.status = 'delivered';
  const authorMessageReceipt = waitForEvent(author, 'message_read');
  const enabledResponse = await patchRead(`/messages/${messageId}/read`);
  assert.equal(enabledResponse.status, 200);
  assert.equal((await authorMessageReceipt).readerId, readerId);
});
