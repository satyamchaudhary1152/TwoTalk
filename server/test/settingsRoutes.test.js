import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_settings_tests',
  JWT_SECRET: 'settings-test-jwt-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173',
  USER_ONE_USERNAME: 'settings-one',
  USER_ONE_EMAIL: 'settings-one@example.com',
  USER_ONE_DISPLAY_NAME: 'Settings One',
  USER_ONE_PASSWORD: 'SettingsOnePassword123',
  USER_TWO_USERNAME: 'settings-two',
  USER_TWO_EMAIL: 'settings-two@example.com',
  USER_TWO_DISPLAY_NAME: 'Settings Two',
  USER_TWO_PASSWORD: 'SettingsTwoPassword123'
});

const [{ app }, { env }, { User }, { Session }, { SupportReport }] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/models/User.js'),
  import('../src/models/Session.js'),
  import('../src/models/SupportReport.js')
]);

async function startSettingsServer(t) {
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const userId = '64b000000000000000000001';
  const sessionId = '550e8400-e29b-41d4-a716-000000000001';
  const originalUserFindById = User.findById;
  const originalSessionFindOne = Session.findOne;
  const user = { _id: new mongoose.Types.ObjectId(userId), username: 'settings-user', displayName: 'Settings User' };

  User.findById = async (id) => String(id) === userId ? user : null;
  Session.findOne = async (filter) => (
    filter.sessionId === sessionId
    && String(filter.userId) === userId
    && filter.revokedAt === null
    && filter.expiresAt?.$gt instanceof Date
  ) ? {
    sessionId,
    userId,
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000)
  } : null;

  t.after(() => {
    User.findById = originalUserFindById;
    Session.findOne = originalSessionFindOne;
  });

  const token = jwt.sign(
    { sub: userId, sid: sessionId },
    env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '5m' }
  );
  const request = (path, method = 'GET', body) => fetch(
    `http://127.0.0.1:${server.address().port}/api${path}`,
    {
      method,
      headers: {
        Origin: env.clientOrigins[0],
        Cookie: `twotalk_token=${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }
  );

  return { request, userId };
}

test('support reports require authentication and validate report input', async (t) => {
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const unauthorized = await fetch(`http://127.0.0.1:${server.address().port}/api/support/reports`, {
    method: 'POST',
    headers: { Origin: env.clientOrigins[0], 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'other', description: 'Short report details' })
  });
  assert.equal(unauthorized.status, 401);
});

test('support reports persist authenticated submissions', async (t) => {
  const { request, userId } = await startSettingsServer(t);
  const originalCreate = SupportReport.create;
  let createdInput = null;
  SupportReport.create = async (input) => {
    createdInput = input;
    return {
      _id: new mongoose.Types.ObjectId(),
      status: 'open',
      createdAt: new Date()
    };
  };
  t.after(() => { SupportReport.create = originalCreate; });

  const invalid = await request('/support/reports', 'POST', {
    category: 'other',
    description: 'short'
  });
  assert.equal(invalid.status, 400);

  const submitted = await request('/support/reports', 'POST', {
    category: 'media',
    description: 'An uploaded image could not be removed safely.',
    technicalDetails: 'Storage settings test'
  });
  assert.equal(submitted.status, 201);
  assert.equal(String(createdInput.user), userId);
  assert.equal(createdInput.category, 'media');
  assert.equal(createdInput.description, 'An uploaded image could not be removed safely.');
});

test('storage deletion rejects a public ID outside the account folder', async (t) => {
  const { request, userId } = await startSettingsServer(t);
  const deleted = await request('/storage/assets', 'DELETE', {
    publicId: 'twotalk/user_64b000000000000000000099/other-image'
  });
  assert.equal(deleted.status, 403);
  assert.notEqual(deleted.status, 500);
  assert.equal(String(userId).length, 24);
});
