import { env } from '../config/env.js';

export function setAuthCookie(res, token) {
  res.cookie('twotalk_token', token, { ...env.cookieOptions, maxAge: 7 * 24 * 60 * 60 * 1000 });
}

export function clearAuthCookie(res) {
  res.clearCookie('twotalk_token', env.cookieOptions);
}
