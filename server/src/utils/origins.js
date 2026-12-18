import { env } from '../config/env.js';

export function isTrustedOrigin(origin) {
  return typeof origin === 'string' && env.clientOrigins.includes(origin);
}

export function isUnsafeMethod(method) {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method).toUpperCase());
}
