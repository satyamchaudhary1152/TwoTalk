import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { env } from '../config/env.js';

function isAllowedAccount(user) {
  return env.allowedAccounts.some((account) => account.username === user.username && account.email === user.email);
}

export async function authenticate(req, res, next) {
  try {
    const token = req.cookies.twotalk_token;
    if (!token) return res.status(401).json({ error: 'Authentication required.' });
    const payload = jwt.verify(token, env.JWT_SECRET);
    const user = await User.findById(payload.sub);
    if (!user || !isAllowedAccount(user)) return res.status(401).json({ error: 'Session is no longer valid.' });
    req.user = user;
    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    next(error);
  }
}

export function socketUserIsAllowed(user) {
  return Boolean(user && isAllowedAccount(user));
}
