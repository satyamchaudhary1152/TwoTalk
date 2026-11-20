import { createHmac } from 'node:crypto';

export function createTurnCredentials({ secret, identity, ttlSeconds, now = Date.now() }) {
  const expiresAt = Math.floor(now / 1000) + ttlSeconds;
  const username = `${expiresAt}:${identity}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential, expiresAt };
}
