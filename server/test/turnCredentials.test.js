import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createTurnCredentials } from '../src/services/turnCredentials.js';

test('creates expiring TURN REST credentials without exposing the shared secret', () => {
  const now = 1_800_000_000_000;
  const result = createTurnCredentials({
    secret: 'turn-server-secret',
    identity: 'authorized-user-id',
    ttlSeconds: 1800,
    now
  });
  const expectedUsername = `${Math.floor(now / 1000) + 1800}:authorized-user-id`;
  const expectedCredential = createHmac('sha1', 'turn-server-secret').update(expectedUsername).digest('base64');

  assert.equal(result.username, expectedUsername);
  assert.equal(result.credential, expectedCredential);
  assert.equal(result.expiresAt, Math.floor(now / 1000) + 1800);
  assert.equal(JSON.stringify(result).includes('turn-server-secret'), false);
});
