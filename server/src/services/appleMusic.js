import jwt from 'jsonwebtoken';

export const APPLE_MUSIC_TOKEN_TTL_SECONDS = 15 * 60;

export class AppleMusicConfigurationError extends Error {
  constructor() {
    super('Apple Music is not configured on the server.');
    this.name = 'AppleMusicConfigurationError';
  }
}

export class AppleMusicTokenError extends Error {
  constructor() {
    super('An Apple Music developer token could not be created.');
    this.name = 'AppleMusicTokenError';
  }
}

export function createAppleMusicDeveloperToken(config, nowMs = Date.now()) {
  if (!config.appleMusicConfigured
    || !config.APPLE_MUSIC_TEAM_ID?.trim()
    || !config.APPLE_MUSIC_KEY_ID?.trim()
    || !config.APPLE_MUSIC_PRIVATE_KEY?.trim()) {
    throw new AppleMusicConfigurationError();
  }

  const allowedOrigins = config.NODE_ENV === 'production'
    ? [new URL(config.CLIENT_URL).origin]
    : config.clientOrigins;
  if (!allowedOrigins?.length) throw new AppleMusicConfigurationError();

  const issuedAt = Math.floor(nowMs / 1000);
  const expiresAt = issuedAt + APPLE_MUSIC_TOKEN_TTL_SECONDS;
  const privateKey = config.APPLE_MUSIC_PRIVATE_KEY.replace(/\\n/g, '\n');

  try {
    const developerToken = jwt.sign({
      iss: config.APPLE_MUSIC_TEAM_ID,
      iat: issuedAt,
      exp: expiresAt,
      origin: allowedOrigins
    }, privateKey, {
      algorithm: 'ES256',
      keyid: config.APPLE_MUSIC_KEY_ID
    });
    return { developerToken, expiresAt: new Date(expiresAt * 1000).toISOString() };
  } catch {
    throw new AppleMusicTokenError();
  }
}
