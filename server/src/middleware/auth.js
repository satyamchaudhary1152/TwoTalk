
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { findActiveSession } from '../services/sessions.js';

export async function authenticate(req, res, next) {
  try {
    const token = req.cookies.twotalk_token;

    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const payload = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ['HS256']
    });

    if (
      typeof payload.sub !== 'string'
      || !/^[a-f\d]{24}$/i.test(payload.sub)
      || typeof payload.sid !== 'string'
      || !/^[0-9a-f-]{36}$/i.test(payload.sid)
    ) {
      return res.status(401).json({ error: 'Session is no longer valid.' });
    }

    const session = await findActiveSession(payload.sid, payload.sub);

    if (!session) {
      return res.status(401).json({ error: 'Session is no longer valid.' });
    }

    const user = await User.findById(payload.sub);

    if (!user) {
      return res.status(401).json({ error: 'Session is no longer valid.' });
    }

    req.user = user;
    req.session = session;
    req.sessionId = payload.sid;

    return next();
  } catch (error) {
    if (
      error instanceof jwt.JsonWebTokenError
      || error instanceof jwt.TokenExpiredError
    ) {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }

    return next(error);
  }
}

export function socketUserIsAllowed(user) {
  return Boolean(user);
}
