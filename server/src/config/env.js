import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1),
  MONGODB_DNS_SERVERS: z.string().optional(),
  JWT_SECRET: z.string().min(32),
  CLIENT_URL: z.string().url(),
  CLIENT_URLS: z.string().optional(),
  COOKIE_DOMAIN: z.string().optional(),
  USER_ONE_USERNAME: z.string().min(1),
  USER_ONE_EMAIL: z.string().email(),
  USER_ONE_DISPLAY_NAME: z.string().min(1),
  USER_ONE_PASSWORD: z.string().min(12),
  USER_TWO_USERNAME: z.string().min(1),
  USER_TWO_EMAIL: z.string().email(),
  USER_TWO_DISPLAY_NAME: z.string().min(1),
  USER_TWO_PASSWORD: z.string().min(12),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  MAX_IMAGE_SIZE_MB: z.coerce.number().positive().default(5),
  STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
  TURN_URLS: z.string().optional().default(''),
  TURN_SHARED_SECRET: z.string().optional(),
  TURN_CREDENTIAL_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(3600)
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Invalid environment configuration: ${parsed.error.message}`);
}

const config = parsed.data;
const accountIdentifiers = [
  config.USER_ONE_USERNAME.toLowerCase(),
  config.USER_ONE_EMAIL.toLowerCase(),
  config.USER_TWO_USERNAME.toLowerCase(),
  config.USER_TWO_EMAIL.toLowerCase()
];
if (new Set(accountIdentifiers).size !== accountIdentifiers.length) {
  throw new Error('Each authorized account must use a distinct username and email.');
}

const stunUrls = config.STUN_URLS.split(',').map((url) => url.trim()).filter(Boolean);
const turnUrls = config.TURN_URLS.split(',').map((url) => url.trim()).filter(Boolean);
if (stunUrls.some((url) => !/^stuns?:/i.test(url))) {
  throw new Error('STUN_URLS must contain only stun: or stuns: URLs.');
}
if (turnUrls.some((url) => !/^turns?:/i.test(url))) {
  throw new Error('TURN_URLS must contain only turn: or turns: URLs.');
}
if (turnUrls.length && !config.TURN_SHARED_SECRET) {
  throw new Error('TURN_SHARED_SECRET is required when TURN_URLS is configured.');
}

function normalizeOrigin(value) {
  const parsedUrl = new URL(value);
  if (parsedUrl.pathname !== '/' || parsedUrl.search || parsedUrl.hash) {
    throw new Error('Frontend allowlist entries must be origins without a path, query, or fragment.');
  }
  return parsedUrl.origin;
}

export const env = {
  ...config,
  stunUrls,
  turnUrls,
  clientOrigins: [...new Set([config.CLIENT_URL, ...(config.CLIENT_URLS ?? '').split(',')]
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map(normalizeOrigin))],
  allowedAccounts: [
    { username: config.USER_ONE_USERNAME.toLowerCase(), email: config.USER_ONE_EMAIL.toLowerCase() },
    { username: config.USER_TWO_USERNAME.toLowerCase(), email: config.USER_TWO_EMAIL.toLowerCase() }
  ],
  get cookieOptions() {
    return {
      httpOnly: true,
      secure: config.NODE_ENV === 'production',
      sameSite: config.NODE_ENV === 'production' ? 'none' : 'lax',
      ...(config.COOKIE_DOMAIN ? { domain: config.COOKIE_DOMAIN } : {}),
      path: '/'
    };
  }
};
