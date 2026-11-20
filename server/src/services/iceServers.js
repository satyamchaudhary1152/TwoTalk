import { env } from '../config/env.js';
import { createTurnCredentials } from './turnCredentials.js';

export function getIceServers(userId) {
  const iceServers = [];
  if (env.stunUrls.length) iceServers.push({ urls: env.stunUrls });
  if (env.turnUrls.length) {
    const credentials = createTurnCredentials({
      secret: env.TURN_SHARED_SECRET,
      identity: String(userId),
      ttlSeconds: env.TURN_CREDENTIAL_TTL_SECONDS
    });
    iceServers.push({
      urls: env.turnUrls,
      username: credentials.username,
      credential: credentials.credential
    });
  }
  return iceServers;
}
