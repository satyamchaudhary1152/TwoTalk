import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import test from 'node:test';
import jwt from 'jsonwebtoken';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_auth_tests',
  JWT_SECRET: 'test-only-jwt-secret-that-is-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173',
  USER_ONE_USERNAME: 'legacy-one',
  USER_ONE_EMAIL: 'legacy-one@example.com',
  USER_ONE_DISPLAY_NAME: 'Legacy One',
  USER_ONE_PASSWORD: 'LegacyOnePassword123',
  USER_TWO_USERNAME: 'legacy-two',
  USER_TWO_EMAIL: 'legacy-two@example.com',
  USER_TWO_DISPLAY_NAME: 'Legacy Two',
  USER_TWO_PASSWORD: 'LegacyTwoPassword123'
});

const [{ app }, { User }, { Session }] = await Promise.all([
  import('../src/app.js'),
  import('../src/models/User.js'),
  import('../src/models/Session.js')
]);

test('registration, login compatibility, generic errors, and rate limits', { timeout: 30_000 }, async () => {
  const originalFindOne = User.findOne;
  const originalFindById = User.findById;
  const originalCreate = User.create;
  const originalIndexes = User.collection.indexes;
  const originalSessionCreate = Session.create;
  const originalSessionFindOne = Session.findOne;
  const originalSessionUpdateOne = Session.updateOne;
  const sessions = [];
  const users = [];
  let duplicateOnCreate = false;
  let configuredIndexes = [
    { name: 'username_1', key: { username: 1 }, unique: true },
    { name: 'email_present_unique', key: { email: 1 }, unique: true, partialFilterExpression: { email: { $type: 'string' } } },
    { name: 'phone_number_unique', key: { phoneNumber: 1 }, unique: true, partialFilterExpression: { phoneNumber: { $type: 'string' } } }
  ];

  User.collection.indexes = async () => configuredIndexes;
  User.findOne = (filter) => {
    const clauses = filter.$or ?? [filter];
    const found = users.find((user) => clauses.some((clause) => Object.entries(clause)
      .every(([key, value]) => user[key] === value)));
    const query = Promise.resolve(found ?? null);
    query.select = () => query;
    return query;
  };
  User.findById = async (id) => users.find((user) => String(user._id) === String(id)) ?? null;
  User.create = async (data) => {
    if (duplicateOnCreate) {
      throw Object.assign(new Error('duplicate key'), { code: 11000, keyPattern: { phoneNumber: 1 } });
    }
    const user = new User({ ...data, _id: new mongoose.Types.ObjectId() });
    users.push(user);
    return user;
  };

  Session.create = async (data) => {
  const session = {
    ...data,
    revokedAt: null,
    _id: new mongoose.Types.ObjectId()
  };

  sessions.push(session);
  return session;
};

Session.findOne = async (filter) => {
  return sessions.find((session) =>
    session.sessionId === filter.sessionId
    && String(session.userId) === String(filter.userId)
    && session.revokedAt === null
    && session.expiresAt > new Date()
  ) ?? null;
};

Session.updateOne = async (filter, update) => {
  const session = sessions.find((item) =>
    String(item._id) === String(filter._id)
    && item.revokedAt === null
    && item.expiresAt > new Date()
  );

  if (!session) return { modifiedCount: 0 };

  Object.assign(session, update.$set);
  return { modifiedCount: 1 };
};

  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(`${baseUrl}/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173' },
    body: JSON.stringify(body)
  });

  try {
    configuredIndexes = [{ name: 'username_1', key: { username: 1 }, unique: true }];
    const indexesUnavailable = await post('register', {
      phoneNumber: '+1 415 555 2670',
      username: 'alice',
      password: 'a-strong-password',
      confirmPassword: 'a-strong-password'
    });
    assert.equal(indexesUnavailable.status, 503);
    assert.equal(users.length, 0);
    configuredIndexes = [
      { name: 'username_1', key: { username: 1 }, unique: true },
      { name: 'email_present_unique', key: { email: 1 }, unique: true, partialFilterExpression: { email: { $type: 'string' } } },
      { name: 'phone_number_unique', key: { phoneNumber: 1 }, unique: true, partialFilterExpression: { phoneNumber: { $type: 'string' } } }
    ];

    const invalid = await post('register', {
      phoneNumber: '4155552671',
      username: 'alice',
      password: 'a-strong-password',
      confirmPassword: 'a-strong-password'
    });
    assert.equal(invalid.status, 400);
    assert.equal(users.length, 0);

    const mismatchedPassword = await post('register', {
      phoneNumber: '+1 415 555 2670',
      username: 'alice',
      password: 'a-strong-password',
      confirmPassword: 'a-different-password'
    });
    assert.equal(mismatchedPassword.status, 400);
    assert.equal(users.length, 0);

    const registration = await post('register', {
      phoneNumber: '+1 (415) 555-2671',
      username: 'Alice',
      password: 'a-strong-password',
      confirmPassword: 'a-strong-password'
    });
    assert.equal(registration.status, 201);
    const registrationBody = await registration.json();
    assert.equal(registrationBody.user.username, 'alice');
    assert.equal(registrationBody.user.phoneVerified, false);
    assert.equal('phoneNumber' in registrationBody.user, false);
    assert.equal('passwordHash' in registrationBody.user, false);
    assert.notEqual(users[0].passwordHash, 'a-strong-password');
    assert.equal(await bcrypt.compare('a-strong-password', users[0].passwordHash), true);
    const setCookie = registration.headers.get('set-cookie');
    const registrationToken = setCookie
    .split(';')[0]
    .slice('twotalk_token='.length);

    const registrationClaims = jwt.decode(registrationToken);

    assert.equal(typeof registrationClaims.sid, 'string');
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].sessionId, registrationClaims.sid);
    assert.equal(sessions[0].revokedAt, null);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.equal(users[0].phoneNumber, '+14155552671');
    const currentUser = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: setCookie.split(';')[0] }
    });
    assert.equal(currentUser.status, 200);
    assert.equal('phoneNumber' in (await currentUser.json()).user, false);

    const duplicateUsername = await post('register', {
      phoneNumber: '+1 415 555 2672',
      username: 'ALICE',
      password: 'another-strong-password',
      confirmPassword: 'another-strong-password'
    });
    assert.equal(duplicateUsername.status, 409);

    const duplicatePhone = await post('register', {
      phoneNumber: '+1 415 555 2671',
      username: 'alice-two',
      password: 'another-strong-password',
      confirmPassword: 'another-strong-password'
    });
    assert.equal(duplicatePhone.status, 409);

    duplicateOnCreate = true;
    const duplicateRace = await post('register', {
      phoneNumber: '+1 415 555 2673',
      username: 'alice-three',
      password: 'another-strong-password',
      confirmPassword: 'another-strong-password'
    });
    duplicateOnCreate = false;
    assert.equal(duplicateRace.status, 409);

    const usernameLogin = await post('login', { identifier: 'ALICE', password: 'a-strong-password' });
    assert.equal(usernameLogin.status, 200);
    const phoneLogin = await post('login', { identifier: '+1 (415) 555-2671', password: 'a-strong-password' });
    assert.equal(phoneLogin.status, 200);

    const legacyHash = await bcrypt.hash('LegacyExistingPassword123', 4);
    const legacyUser = new User({
      _id: new mongoose.Types.ObjectId(),
      username: 'legacy-one',
      email: 'legacy-one@example.com',
      displayName: 'Legacy One',
      passwordHash: legacyHash
    });
    users.push(legacyUser);
    const legacyUsernameLogin = await post('login', { username: 'LEGACY-ONE', password: 'LegacyExistingPassword123' });
    assert.equal(legacyUsernameLogin.status, 200);
    const legacyEmailLogin = await post('login', { identifier: 'legacy-one@example.com', password: 'LegacyExistingPassword123' });
    assert.equal(legacyEmailLogin.status, 200);
    assert.equal(legacyUser.passwordHash, legacyHash);

    const wrongPassword = await post('login', { identifier: 'alice', password: 'incorrect-password' });
    const unknownAccount = await post('login', { identifier: 'not-a-user', password: 'incorrect-password' });
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownAccount.status, 401);
    assert.equal((await wrongPassword.json()).error, (await unknownAccount.json()).error);

    let limited = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const response = await post('login', { identifier: 'unknown', password: 'bad-password' });
      if (response.status === 429) {
        limited = true;
        break;
      }
    }
    assert.equal(limited, true);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    User.findOne = originalFindOne;
    User.findById = originalFindById;
    User.create = originalCreate;
    User.collection.indexes = originalIndexes;
    Session.create = originalSessionCreate;
    Session.findOne = originalSessionFindOne;
    Session.updateOne = originalSessionUpdateOne;
  }
});
