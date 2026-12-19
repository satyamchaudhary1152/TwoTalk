import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import http from 'node:http';
import { io as createSocketClient } from 'socket.io-client';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_security_tests',
  JWT_SECRET: 'security-test-jwt-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173',
  USER_ONE_USERNAME: 'security-one',
  USER_ONE_EMAIL: 'security-one@example.com',
  USER_ONE_DISPLAY_NAME: 'Security One',
  USER_ONE_PASSWORD: 'SecurityOnePassword123',
  USER_TWO_USERNAME: 'security-two',
  USER_TWO_EMAIL: 'security-two@example.com',
  USER_TWO_DISPLAY_NAME: 'Security Two',
  USER_TWO_PASSWORD: 'SecurityTwoPassword123'
});

const [{ app }, { env }, { User }, {Session}, { Conversation }, { Message }, { isTrustedOrigin }, { verifySocketJwt, sendSchema, initializeSockets }, { isCallParticipant }, { assertConversationAccess }] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/models/User.js'),
  import('../src/models/Session.js'),
  import('../src/models/Conversation.js'),
  import('../src/models/Message.js'),
  import('../src/utils/origins.js'),
  import('../src/sockets/index.js'),
  import('../src/sockets/calls.js'),
  import('../src/services/conversation.js')
]);

function closeHttpServer(server) {
  return new Promise((resolve) => {
    if (!server?.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

async function startSocketServer(t) {
  const originalSessionFindOne = Session.findOne;
  const originalFindById = User.findById;
  const originalUpdateOne = User.updateOne;
  const originalConversationFind = Conversation.find;
  const originalConversationFindOne = Conversation.findOne;
  const originalMessageFind = Message.find;
  const originalMessageUpdateMany = Message.updateMany;
  const userId = new mongoose.Types.ObjectId();
  const otherUserId = new mongoose.Types.ObjectId();
  const participantConversationId = new mongoose.Types.ObjectId();
  const foreignConversationId = new mongoose.Types.ObjectId();
  const user = new User({
    _id: userId,
    username: 'socket-user',
    displayName: 'Socket User',
    isOnline: false
  });
  const sessionId = '550e8400-e29b-41d4-a716-446655440000';

  const activeSession = {
    sessionId,
    userId,
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    lastActiveAt: new Date()
  };

  User.findById = (id) => {
    const result = String(id) === String(userId) ? user : null;
    return {
      select() { return this; },
      then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); }
    };
  };
  Session.findOne = async (filter) => {
  if (
    filter.sessionId === activeSession.sessionId
    && String(filter.userId) === String(activeSession.userId)
    && activeSession.revokedAt === null
    && activeSession.expiresAt > new Date()
  ) {
    return activeSession;
  }

  return null;
};
  User.updateOne = async () => ({ acknowledged: true, modifiedCount: 1 });
  Conversation.find = () => ({ select: async () => [] });
  Conversation.findOne = async (query) => {
    if (String(query._id) === String(participantConversationId)
      && String(query.participants) === String(userId)) {
      return {
        _id: participantConversationId,
        pairKey: `${String(userId)}:${String(otherUserId)}`,
        participants: [userId, otherUserId]
      };
    }
    return null;
  };
  Message.find = () => ({ select: async () => [] });
  Message.updateMany = async () => ({ acknowledged: true, modifiedCount: 0 });

  const httpServer = http.createServer(app);
  const socketServer = initializeSockets(httpServer);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${httpServer.address().port}`;

  t.after(async () => {
    await new Promise((resolve) => socketServer.close(() => resolve()));
    await closeHttpServer(httpServer);
    await new Promise((resolve) => setTimeout(resolve, 20));
    User.findById = originalFindById;
    Session.findOne = originalSessionFindOne;
    User.updateOne = originalUpdateOne;
    Conversation.find = originalConversationFind;
    Conversation.findOne = originalConversationFindOne;
    Message.find = originalMessageFind;
    Message.updateMany = originalMessageUpdateMany;
  });

  return {
    url,
    socketServer,
    userId,
    sessionId,
    participantConversationId,
    foreignConversationId
  };
}

function connectSocket(url, { origin, token, transport = 'websocket' }) {
  return new Promise((resolve, reject) => {
    const extraHeaders = {};
    if (origin !== undefined) extraHeaders.origin = origin;
    if (token !== undefined) extraHeaders.cookie = `twotalk_token=${token}`;
    const socket = createSocketClient(url, {
      transports: [transport],
      forceNew: true,
      reconnection: false,
      withCredentials: true,
      extraHeaders
    });
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`Socket timed out for ${transport}.`));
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

test('socket origin allowlist accepts trusted and rejects unknown or missing origins', () => {
  assert.equal(isTrustedOrigin(env.clientOrigins[0]), true);
  assert.equal(isTrustedOrigin('https://attacker.example'), false);
  assert.equal(isTrustedOrigin(undefined), false);
});

test('real Socket.IO connections accept trusted origins and reject unknown or missing origins', { timeout: 15_000 }, async (t) => {
  const { url, userId, sessionId } = await startSocketServer(t);
  const token = jwt.sign(
  { sub: String(userId), sid: sessionId },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);

  for (const transport of ['websocket', 'polling']) {
    const socket = await connectSocket(url, {
      origin: env.clientOrigins[0],
      token,
      transport
    });
    assert.equal(socket.connected, true);
    socket.close();
  }

  for (const transport of ['websocket', 'polling']) {
    await assert.rejects(
      connectSocket(url, { origin: 'https://attacker.example', token, transport }),
      /xhr poll error|websocket error|HTTP long-polling|Unexpected server response/i
    );
    await assert.rejects(
      connectSocket(url, { token, transport }),
      /xhr poll error|websocket error|HTTP long-polling|Unexpected server response/i
    );
  }
});

test('real Socket.IO authentication rejects missing, invalid, and expired JWTs', { timeout: 15_000 }, async (t) => {
  const { url, userId, sessionId } = await startSocketServer(t);
  const validToken = jwt.sign(
  { sub: String(userId), sid: sessionId },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);

const expiredToken = jwt.sign(
  { sub: String(userId), sid: sessionId },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '-1s' }
);

  for (const transport of ['websocket', 'polling']) {
    const socket = await connectSocket(url, {
      origin: env.clientOrigins[0],
      token: validToken,
      transport
    });
    assert.equal(socket.connected, true);
    socket.close();

    await assert.rejects(
      connectSocket(url, { origin: env.clientOrigins[0], transport }),
      /Authentication required/i
    );
    await assert.rejects(
      connectSocket(url, { origin: env.clientOrigins[0], token: 'invalid', transport }),
      /Unauthorized connection/i
    );
    await assert.rejects(
      connectSocket(url, { origin: env.clientOrigins[0], token: expiredToken, transport }),
      /Unauthorized connection|Session expired/i
    );
  }
});

test('real Socket.IO conversation joins acknowledge success and reject non-participants for both transports', { timeout: 20_000 }, async (t) => {
  const { url, userId, sessionId, participantConversationId, foreignConversationId } = await startSocketServer(t);
  const token = jwt.sign(
  { sub: String(userId), sid: sessionId },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);

  for (const transport of ['websocket', 'polling']) {
    const socket = await connectSocket(url, {
      origin: env.clientOrigins[0],
      token,
      transport
    });
    const success = await new Promise((resolve) => {
      socket.timeout(3000).emit('join_conversation', { conversationId: String(participantConversationId) }, (error, response) => {
        resolve({ timedOut: Boolean(error), response });
      });
    });
    assert.equal(success.timedOut, false);
    assert.equal(success.response.ok, true);
    assert.equal(success.response.conversationId, String(participantConversationId));

    const denied = await new Promise((resolve) => {
      socket.timeout(3000).emit('join_conversation', { conversationId: String(foreignConversationId) }, (error, response) => {
        resolve({ timedOut: Boolean(error), response });
      });
    });
    assert.equal(denied.timedOut, false);
    assert.equal(denied.response.error, 'Conversation access denied.');
    socket.close();
  }
});

test('a late conversation join acknowledgement cannot call a timed-out client callback again', { timeout: 15_000 }, async (t) => {
  const { url, userId, sessionId, participantConversationId } = await startSocketServer(t);
  const originalFindOne = Conversation.findOne;
  Conversation.findOne = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return originalFindOne(...args);
  };
  const token = jwt.sign(
  { sub: String(userId), sid: sessionId },
  env.JWT_SECRET,
  { algorithm: 'HS256', expiresIn: '5m' }
);
  const socket = await connectSocket(url, { origin: env.clientOrigins[0], token });
  let callbackCount = 0;
  const result = await new Promise((resolve) => {
    socket.timeout(20).emit('join_conversation', { conversationId: String(participantConversationId) }, (error, response) => {
      callbackCount += 1;
      resolve({ timedOut: Boolean(error), response });
    });
  });

  assert.equal(result.timedOut, true);
  assert.equal(result.response, undefined);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(callbackCount, 1);
  socket.close();
});

test('mutating REST requests require a trusted origin', async (t) => {
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const missing = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
  const unknown = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Origin: 'https://attacker.example' }
  });
  const trusted = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Origin: env.clientOrigins[0] }
  });

  assert.equal(missing.status, 403);
  assert.equal(unknown.status, 403);
  assert.equal(trusted.status, 204);
});

test('socket JWT accepts valid HS256 tokens and rejects missing, invalid, expired, or malformed subjects', () => {
  const userId = new mongoose.Types.ObjectId().toString();
  const sessionId = '550e8400-e29b-41d4-a716-446655440000';

  const valid = jwt.sign(
    { sub: userId, sid: sessionId },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '5m' }
  );

  const expired = jwt.sign(
    { sub: userId, sid: sessionId },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '-1s' }
  );

  assert.equal(verifySocketJwt(valid).sub, userId);
  assert.equal(verifySocketJwt(valid).sid, sessionId);

  assert.throws(() => verifySocketJwt(null));
  assert.throws(() => verifySocketJwt('invalid'));
  assert.throws(() => verifySocketJwt(expired));

  assert.throws(() => verifySocketJwt(
    jwt.sign({ sub: userId }, env.JWT_SECRET, { algorithm: 'HS256' })
  ));

  assert.throws(() => verifySocketJwt(
    jwt.sign({ sub: 'not-an-object-id', sid: sessionId }, env.JWT_SECRET, { algorithm: 'HS256' })
  ));
});


test('REST authentication accepts valid session JWT and rejects missing, invalid, expired, legacy, and revoked sessions', async (t) => {
  const originalFindById = User.findById;
  const originalSessionFindOne = Session.findOne;

  const userId = new mongoose.Types.ObjectId();
  const sessionId = '550e8400-e29b-41d4-a716-446655440000';

  const user = new User({
    _id: userId,
    username: 'security-user',
    displayName: 'Security User'
  });

  const activeSession = {
    sessionId,
    userId,
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    lastActiveAt: new Date()
  };

  User.findById = async (id) =>
    String(id) === String(userId) ? user : null;

  Session.findOne = async (filter) => {
    if (
      filter.sessionId === sessionId
      && String(filter.userId) === String(userId)
      && activeSession.revokedAt === null
      && activeSession.expiresAt > new Date()
    ) {
      return activeSession;
    }

    return null;
  };

  t.after(() => {
    User.findById = originalFindById;
    Session.findOne = originalSessionFindOne;
  });

  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });

  t.after(() => server.close());

  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const validToken = jwt.sign(
    { sub: String(userId), sid: sessionId },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '5m' }
  );

  const expiredToken = jwt.sign(
    { sub: String(userId), sid: sessionId },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '-1s' }
  );

  const legacyToken = jwt.sign(
    { sub: String(userId) },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '5m' }
  );

  const valid = await fetch(`${baseUrl}/api/users/me`, {
    headers: { Cookie: `twotalk_token=${validToken}` }
  });

  const missing = await fetch(`${baseUrl}/api/users/me`);

  const invalid = await fetch(`${baseUrl}/api/users/me`, {
    headers: { Cookie: 'twotalk_token=invalid' }
  });

  const expired = await fetch(`${baseUrl}/api/users/me`, {
    headers: { Cookie: `twotalk_token=${expiredToken}` }
  });

  const legacy = await fetch(`${baseUrl}/api/users/me`, {
    headers: { Cookie: `twotalk_token=${legacyToken}` }
  });

  assert.equal(valid.status, 200);
  assert.equal(missing.status, 401);
  assert.equal(invalid.status, 401);
  assert.equal(expired.status, 401);
  assert.equal(legacy.status, 401);

  activeSession.revokedAt = new Date();

  const revoked = await fetch(`${baseUrl}/api/users/me`, {
    headers: { Cookie: `twotalk_token=${validToken}` }
  });

  assert.equal(revoked.status, 401);
});


test('non-participants cannot access conversations and call signaling', async (t) => {
  const originalFindOne = Conversation.findOne;
  let query;
  Conversation.findOne = async (value) => {
    query = value;
    return null;
  };
  t.after(() => { Conversation.findOne = originalFindOne; });

  await assert.rejects(
    assertConversationAccess('64b000000000000000000010', '64b000000000000000000003'),
    (error) => error.status === 404
  );
  assert.equal(query.participants, '64b000000000000000000003');

  const call = {
    callerId: '64b000000000000000000001',
    calleeId: '64b000000000000000000002'
  };
  assert.equal(isCallParticipant(call, call.callerId), true);
  assert.equal(isCallParticipant(call, call.calleeId), true);
  assert.equal(isCallParticipant(call, '64b000000000000000000003'), false);
});

test('socket text schema rejects client-supplied sender identity', () => {
  const valid = {
    conversationId: '64b000000000000000000010',
    type: 'text',
    text: 'hello',
    clientMessageId: 'client-1'
  };
  assert.equal(sendSchema.safeParse(valid).success, true);
  assert.equal(sendSchema.safeParse({ ...valid, senderId: '64b000000000000000000002' }).success, false);
});
