import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_preferences_tests',
  JWT_SECRET: 'preferences-test-jwt-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173'
});

const [{ app }, { env }, { User }, { UserPreferences }, privacy] = await Promise.all([
  import('../src/app.js'),
  import('../src/config/env.js'),
  import('../src/models/User.js'),
  import('../src/models/UserPreferences.js'),
  import('../src/services/privacy.js')
]);

const userId = '64b000000000000000000001';
const { Session } = await import('../src/models/Session.js');
const targetId = '64b000000000000000000002';

function queryFor(value) {
  return {
    select() { return this; },
    sort() { return this; },
    limit() { return Promise.resolve(value); },
    lean() { return Promise.resolve(value); }
  };
}

async function startServer(t) {
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, () => resolve(listener));
  });

  t.after(() => new Promise((resolve) => server.close(resolve)));

  const originalSessionFindOne = Session.findOne;
  const sessionId = `550e8400-e29b-41d4-a716-${userId.slice(-12)}`;

  Session.findOne = async (filter) => {
    if (
      filter.sessionId === sessionId
      && String(filter.userId) === userId
      && filter.revokedAt === null
      && filter.expiresAt?.$gt instanceof Date
    ) {
      return {
        sessionId,
        userId,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        lastActiveAt: new Date()
      };
    }

    return null;
  };

  t.after(() => {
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
  return { request, server };
}

function installPreferenceFixture(t) {
  const originals = {
    userFindById: User.findById,
    userFindOne: User.findOne,
    userFind: User.find,
    preferenceFindOne: UserPreferences.findOne,
    preferenceFind: UserPreferences.find,
    preferenceFindOneAndUpdate: UserPreferences.findOneAndUpdate
  };
  const state = { document: null, writeCount: 0 };
  const user = { _id: userId, username: 'viewer', displayName: 'Viewer' };

  User.findById = async (id) => String(id) === userId ? user : null;
  UserPreferences.findOne = (filter) => queryFor(
    state.document && String(filter.user) === userId
      ? { ...state.document, privacy: { ...state.document.privacy }, chat: state.document.chat ? structuredClone(state.document.chat) : undefined }
      : null
  );
  UserPreferences.find = (filter) => queryFor(
    state.document && (filter.user?.$in ?? []).map(String).includes(userId)
      ? [{ ...state.document, privacy: { ...state.document.privacy }, chat: state.document.chat ? structuredClone(state.document.chat) : undefined }]
      : []
  );
  UserPreferences.findOneAndUpdate = async (filter, update) => {
    state.writeCount += 1;
    if (!state.document) {
      state.document = {
        user: userId,
        privacy: { ...privacy.DEFAULT_PRIVACY },
        chat: structuredClone(privacy.DEFAULT_CHAT_PREFERENCES),
        revision: 1,
        schemaVersion: 1
      };
    }
    if (filter.revision !== undefined && state.document.revision !== filter.revision) return null;
    for (const [path, value] of Object.entries(update.$set ?? {})) {
      if (path === 'chat') {
        state.document.chat = structuredClone(value);
        continue;
      }
      if (path.startsWith('privacy.')) {
        const field = path.slice('privacy.'.length);
        state.document.privacy[field] = value;
      } else if (path.startsWith('chat.')) {
        const [, section, field] = path.split('.');
        state.document.chat[section][field] = value;
      }
    }
    if (update.$inc?.revision) state.document.revision += update.$inc.revision;
    return state.document;
  };

  t.after(() => {
    User.findById = originals.userFindById;
    User.findOne = originals.userFindOne;
    User.find = originals.userFind;
    UserPreferences.findOne = originals.preferenceFindOne;
    UserPreferences.find = originals.preferenceFind;
    UserPreferences.findOneAndUpdate = originals.preferenceFindOneAndUpdate;
  });
  return state;
}

test('preferences API returns effective defaults, persists partial updates, and detects stale revisions', async (t) => {
  const state = installPreferenceFixture(t);
  const { request, server } = await startServer(t);

  const unauthorized = await fetch(`http://127.0.0.1:${server.address().port}/api/preferences/me`);
  assert.equal(unauthorized.status, 401);

  const initial = await request('/preferences/me');
  const initialBody = await initial.json();
  assert.equal(initial.status, 200);
  assert.equal(initialBody.preferences.privacy.phoneDiscovery, 'existing_behavior');
  assert.equal(initialBody.preferences.privacy.readReceipts, true);
  assert.equal(initialBody.preferences.revision, 1);
  assert.equal(initialBody.preferences.chat.messages.enterToSend, true);
  assert.equal(initialBody.preferences.chat.media.autoDownloadImages, true);
  assert.equal(state.document, null);

  const updated = await request('/preferences/me', 'PATCH', {
    privacy: { lastSeenVisibility: 'nobody', readReceipts: false },
    revision: 1
  });
  const updatedBody = await updated.json();
  assert.equal(updated.status, 200);
  assert.equal(updatedBody.preferences.privacy.lastSeenVisibility, 'nobody');
  assert.equal(updatedBody.preferences.privacy.readReceipts, false);
  assert.equal(updatedBody.preferences.privacy.phoneDiscovery, 'existing_behavior');
  assert.equal(updatedBody.preferences.revision, 2);

  const chatUpdated = await request('/preferences/me', 'PATCH', {
    chat: {
      messages: { enterToSend: false, showTimestamps: false },
      media: { autoDownloadImages: false },
      wallpaper: {
        type: 'custom',
        value: '',
        customImageUrl: `https://res.cloudinary.com/demo/image/upload/twotalk/user_${userId}/wallpaper.jpg`
      }
    },
    revision: 2
  });
  const chatUpdatedBody = await chatUpdated.json();
  assert.equal(chatUpdated.status, 200);
  assert.equal(chatUpdatedBody.preferences.chat.messages.enterToSend, false);
  assert.equal(chatUpdatedBody.preferences.chat.messages.showTimestamps, false);
  assert.equal(chatUpdatedBody.preferences.chat.media.autoDownloadImages, false);
  assert.equal(chatUpdatedBody.preferences.chat.wallpaper.customImageUrl, `https://res.cloudinary.com/demo/image/upload/twotalk/user_${userId}/wallpaper.jpg`);

  const partial = await request('/preferences/me', 'PATCH', {
    privacy: { phoneDiscovery: 'nobody' },
    revision: 3
  });
  const partialBody = await partial.json();
  assert.equal(partial.status, 200);
  assert.equal(partialBody.preferences.privacy.lastSeenVisibility, 'nobody');
  assert.equal(partialBody.preferences.privacy.phoneDiscovery, 'nobody');
  assert.equal(partialBody.preferences.revision, 4);

  const conflict = await request('/preferences/me', 'PATCH', {
    privacy: { onlineVisibility: 'nobody' },
    revision: 2
  });
  assert.equal(conflict.status, 409);
  assert.equal(state.document.privacy.onlineVisibility, 'everyone');

  const reset = await request('/preferences/me', 'DELETE');
  const resetBody = await reset.json();
  assert.equal(reset.status, 200);
  assert.equal(resetBody.preferences.chat.messages.enterToSend, true);
  assert.equal(resetBody.preferences.chat.wallpaper.type, 'default');
  assert.equal(resetBody.preferences.privacy.lastSeenVisibility, 'nobody');
  assert.equal(resetBody.preferences.privacy.readReceipts, false);
});

test('preferences API rejects unknown fields, invalid values, empty updates, and client ownership IDs', async (t) => {
  const state = installPreferenceFixture(t);
  const { request } = await startServer(t);

  for (const body of [
    { privacy: { onlineVisibility: 'friends' } },
    { privacy: { onlineVisibility: 'nobody', arbitrary: true } },
    { privacy: { onlineVisibility: 'nobody' }, user: targetId },
    { privacy: {} },
    { chat: { wallpaper: { type: 'solid', value: 'red' } } },
    { chat: { wallpaper: { type: 'pattern', value: 'malicious' } } },
    { chat: { wallpaper: { type: 'custom', value: '', customImageUrl: 'https://res.cloudinary.com/demo/image/upload/twotalk/user_another/image.jpg' } } }
  ]) {
    const response = await request('/preferences/me', 'PATCH', body);
    assert.equal(response.status, 400);
  }
  assert.equal(state.writeCount, 0);
});

test('user search matches display-name prefixes without exposing phone numbers', async (t) => {
  const originals = {
    userFindById: User.findById,
    userFind: User.find,
    preferenceFind: UserPreferences.find
  };
  const target = {
    _id: targetId,
    username: 'morgan-wells',
    displayName: 'Morgan Wells',
    phoneNumber: '+14155552671',
    profilePicture: '',
    isOnline: false,
    lastSeen: null
  };
  let searchFilter;
  User.findById = async (id) => String(id) === userId ? { _id: userId } : null;
  User.find = (filter) => {
    searchFilter = filter;
    return {
      select() { return this; },
      sort() { return this; },
      limit() { return Promise.resolve([target]); }
    };
  };
  UserPreferences.find = () => queryFor([]);
  t.after(() => {
    User.findById = originals.userFindById;
    User.find = originals.userFind;
    UserPreferences.find = originals.preferenceFind;
  });

  const { request } = await startServer(t);
  const response = await request('/users/search?q=mor');
  const { users } = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(searchFilter.$or[1], { displayName: { $regex: '^mor', $options: 'i' } });
  assert.equal(users.length, 1);
  assert.equal(users[0].displayName, 'Morgan Wells');
  assert.equal('phoneNumber' in users[0], false);
});

test('phone search honors discovery preferences without serializing phone numbers', async (t) => {
  const originals = {
    userFindById: User.findById,
    userFindOne: User.findOne,
    userFind: User.find,
    preferenceFindOne: UserPreferences.findOne,
    preferenceFind: UserPreferences.find
  };
  const target = {
    _id: targetId,
    username: 'phone-target',
    displayName: 'Phone Target',
    phoneNumber: '+14155552671',
    profilePicture: 'https://images.example/private.jpg',
    isOnline: true,
    lastSeen: new Date()
  };
  let targetPreferences = {
    user: targetId,
    privacy: {
      ...privacy.DEFAULT_PRIVACY,
      phoneVisibility: 'nobody',
      phoneDiscovery: 'nobody',
      profilePhotoVisibility: 'nobody'
    },
    revision: 1,
    schemaVersion: 1
  };
  User.findById = async (id) => String(id) === userId ? { _id: userId } : null;
  User.findOne = (filter) => queryFor(filter.phoneNumber ? { _id: targetId } : null);
  User.find = (filter) => {
    const phoneMatchAllowed = filter.$or.some((clause) => String(clause._id ?? '') === targetId);
    return {
      select() { return this; },
      sort() { return this; },
      limit() { return Promise.resolve(phoneMatchAllowed ? [target] : []); }
    };
  };
  UserPreferences.findOne = (filter) => queryFor(
    String(filter.user) === targetId ? targetPreferences : null
  );
  UserPreferences.find = (filter) => queryFor(
    (filter.user?.$in ?? []).map(String).includes(targetId) ? [targetPreferences] : []
  );
  t.after(() => {
    User.findById = originals.userFindById;
    User.findOne = originals.userFindOne;
    User.find = originals.userFind;
    UserPreferences.findOne = originals.preferenceFindOne;
    UserPreferences.find = originals.preferenceFind;
  });

  const { request } = await startServer(t);
  const encodedPhone = encodeURIComponent('+1 (415) 555-2671');
  const denied = await request(`/users/search?q=${encodedPhone}`);
  assert.equal(denied.status, 200);
  assert.deepEqual((await denied.json()).users, []);

  targetPreferences = {
    ...targetPreferences,
    privacy: { ...targetPreferences.privacy, phoneDiscovery: 'existing_behavior' }
  };
  const allowed = await request(`/users/search?q=${encodedPhone}`);
  const { users } = await allowed.json();
  assert.equal(allowed.status, 200);
  assert.equal(users.length, 1);
  assert.equal(users[0].profilePicture, '');
  assert.equal(users[0].isOnline, true);
  assert.equal('phoneNumber' in users[0], false);
  assert.equal(target.phoneNumber, '+14155552671');
});
