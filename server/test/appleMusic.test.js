import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import {
  AppleMusicConfigurationError,
  AppleMusicTokenError,
  APPLE_MUSIC_TOKEN_TTL_SECONDS,
  createAppleMusicDeveloperToken
} from '../src/services/appleMusic.js';

const generatedKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const privateKey = generatedKey.privateKey.export({ type: 'pkcs8', format: 'pem' });
const publicKey = generatedKey.publicKey.export({ type: 'spki', format: 'pem' });

function config(overrides = {}) {
  return {
    appleMusicConfigured: true,
    APPLE_MUSIC_TEAM_ID: 'TEAMID1234',
    APPLE_MUSIC_KEY_ID: 'KEYID12345',
    APPLE_MUSIC_PRIVATE_KEY: privateKey,
    NODE_ENV: 'production',
    CLIENT_URL: 'https://music.example.test',
    clientOrigins: ['https://music.example.test', 'https://unrelated.example.test'],
    ...overrides
  };
}

test('developer tokens use ES256, expire in 15 minutes, and restrict production origin', () => {
  const nowMs = Date.now();
  const { developerToken, expiresAt } = createAppleMusicDeveloperToken(config(), nowMs);
  const header = jwt.decode(developerToken, { complete: true }).header;
  const claims = jwt.verify(developerToken, publicKey, { algorithms: ['ES256'] });

  assert.equal(header.alg, 'ES256');
  assert.equal(header.kid, 'KEYID12345');
  assert.equal(claims.iss, 'TEAMID1234');
  assert.equal(claims.iat, Math.floor(nowMs / 1000));
  assert.equal(claims.exp - claims.iat, APPLE_MUSIC_TOKEN_TTL_SECONDS);
  assert.deepEqual(claims.origin, ['https://music.example.test']);
  assert.equal(expiresAt, new Date(claims.exp * 1000).toISOString());
});

test('development tokens allow only configured frontend origins and escaped PEM newlines', () => {
  const escapedPrivateKey = privateKey.replace(/\n/g, '\\n');
  const { developerToken } = createAppleMusicDeveloperToken(config({
    NODE_ENV: 'development',
    APPLE_MUSIC_PRIVATE_KEY: escapedPrivateKey
  }));
  const claims = jwt.verify(developerToken, publicKey, { algorithms: ['ES256'] });

  assert.deepEqual(claims.origin, ['https://music.example.test', 'https://unrelated.example.test']);
});

test('missing configuration and malformed signing credentials fail with sanitized errors', () => {
  assert.throws(
    () => createAppleMusicDeveloperToken(config({ appleMusicConfigured: false })),
    AppleMusicConfigurationError
  );
  assert.throws(
    () => createAppleMusicDeveloperToken(config({ APPLE_MUSIC_PRIVATE_KEY: 'not-a-private-key' })),
    (error) => error instanceof AppleMusicTokenError && !error.message.includes('not-a-private-key')
  );
});

test('developer-token endpoint requires TwoTalk authentication and returns a restricted token', async () => {
  const jwtSecret = 'apple-music-test-jwt-secret-at-least-32-characters';
  Object.assign(process.env, {
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_apple_music_tests',
    JWT_SECRET: jwtSecret,
    CLIENT_URL: 'http://localhost:5173',
    USER_ONE_USERNAME: 'apple-test-one',
    USER_ONE_EMAIL: 'apple-test-one@example.test',
    USER_ONE_DISPLAY_NAME: 'Apple Test One',
    USER_ONE_PASSWORD: 'apple-test-one-password',
    USER_TWO_USERNAME: 'apple-test-two',
    USER_TWO_EMAIL: 'apple-test-two@example.test',
    USER_TWO_DISPLAY_NAME: 'Apple Test Two',
    USER_TWO_PASSWORD: 'apple-test-two-password',
    APPLE_MUSIC_TEAM_ID: 'TEAMID1234',
    APPLE_MUSIC_KEY_ID: 'KEYID12345',
    APPLE_MUSIC_PRIVATE_KEY: privateKey
  });
  const { app } = await import('../src/app.js');
  const { User } = await import('../src/models/User.js');
  const { Session } = await import('../src/models/Session.js');
  const originalFindById = User.findById;
  const originalSessionFindOne = Session.findOne;
  const sessionId = '550e8400-e29b-41d4-a716-446655440000';
  const userId = '123456789012345678901234';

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
  User.findById = async () => ({ _id: userId });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/music/apple/developer-token`;
    const unauthorized = await fetch(url);
    assert.equal(unauthorized.status, 401);

    const authToken = jwt.sign(
  { sub: userId, sid: sessionId },
  jwtSecret,
  { algorithm: 'HS256', expiresIn: '1h' }
);
    const response = await fetch(url, {
      headers: {
        Cookie: `twotalk_token=${authToken}`,
        Origin: 'http://localhost:5173'
      }
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/i);
    assert.equal(body.expiresAt, new Date(
      jwt.decode(body.developerToken).exp * 1000
    ).toISOString());
    const claims = jwt.verify(body.developerToken, publicKey, { algorithms: ['ES256'] });
    assert.deepEqual(claims.origin, ['http://localhost:5173']);
    assert.equal(JSON.stringify(body).includes(privateKey), false);
  } finally {
    const closed = new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    server.closeAllConnections();
    await closed;
    User.findById = originalFindById;
    Session.findOne = originalSessionFindOne;
  }
});
