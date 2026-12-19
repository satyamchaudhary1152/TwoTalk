
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import { clearAuthCookie, setAuthCookie } from '../utils/cookies.js';
import { loginSchema, registrationSchema } from '../utils/authSchemas.js';
import { normalizePhoneNumber } from '../utils/identity.js';
import { registrationIndexesReady } from '../services/authIndexes.js';
import { createSession, revokeAllOtherSessions, revokeSession } from '../services/sessions.js';
import { disconnectSessionSockets } from '../sockets/index.js';

const router = Router();
const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12).max(200)
}).strict().refine((value) => value.currentPassword !== value.newPassword, {
  path: ['newPassword'],
  message: 'Choose a password different from your current password.'
});

function validationResponse(error) {
  return {
    error: 'Please check the highlighted fields.',
    details: error.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message
    }))
  };
}

async function createLoginSession(user, req, res) {
  const session = await createSession({
    userId: user._id,
    userAgent: req.get('user-agent')
  });

  const token = jwt.sign(
    {
      sub: String(user._id),
      sid: session.sessionId
    },
    env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: '7d'
    }
  );

  setAuthCookie(res, token);
  return session;
}

router.post('/register', async (req, res, next) => {
  try {
    const input = registrationSchema.parse(req.body);

    if (!await registrationIndexesReady()) {
      return res.status(503).json({
        error: 'Registration is temporarily unavailable while account protections are being prepared.'
      });
    }

    const existing = await User.findOne({
      $or: [
        { username: input.username },
        { phoneNumber: input.phoneNumber }
      ]
    });

    if (existing) {
      return res.status(409).json({
        error: 'That username or phone number is already in use.'
      });
    }

    const passwordHash = await bcrypt.hash(input.password, 12);

    const user = await User.create({
      username: input.username,
      phoneNumber: input.phoneNumber,
      phoneVerified: false,
      passwordHash,
      displayName: input.username
    });

    await createLoginSession(user, req, res);

    return res.status(201).json({ user: user.toJSON() });
  } catch (error) {
    if (error?.name === 'ZodError') {
      return res.status(400).json(validationResponse(error));
    }

    if (error?.code === 11000) {
      return res.status(409).json({
        error: 'That username or phone number is already in use.'
      });
    }

    return next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const identifier = (input.identifier ?? input.username).trim();
    const normalizedIdentifier = identifier.toLowerCase();

    const lookup = [
      { username: normalizedIdentifier },
      { email: normalizedIdentifier }
    ];

    try {
      lookup.push({ phoneNumber: normalizePhoneNumber(identifier) });
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }

    const user = await User.findOne({ $or: lookup }).select('+passwordHash');
    const valid = user
      ? await bcrypt.compare(input.password, user.passwordHash)
      : false;

    if (!user || !valid) {
      return res.status(401).json({
        error: 'Invalid username/phone number or password.'
      });
    }

    await createLoginSession(user, req, res);

    return res.json({ user: user.toJSON() });
  } catch (error) {
    if (error?.name === 'ZodError') {
      return res.status(400).json(validationResponse(error));
    }

    return next(error);
  }
});

// Always clear the browser cookie, including for legacy JWTs.
// A valid new session is also revoked in the database.
router.post('/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.twotalk_token;

    if (token) {
      let payload;

      try {
        payload = jwt.verify(token, env.JWT_SECRET, {
          algorithms: ['HS256']
        });
      } catch {
        payload = null;
      }

      if (
        typeof payload?.sub === 'string'
        && /^[a-f\d]{24}$/i.test(payload.sub)
        && typeof payload.sid === 'string'
      ) {
        const revoked = await revokeSession(payload.sid, payload.sub);
        if (revoked) {
          disconnectSessionSockets(payload.sid);
        }
      }
    }

    clearAuthCookie(res);
    return res.status(204).end();
  } catch (error) {
    clearAuthCookie(res);
    return next(error);
  }
});

router.get('/me', authenticate, (req, res) => {
  return res.json({ user: req.user.toJSON() });
});

router.post('/change-password', authenticate, async (req, res, next) => {
  try {
    const input = passwordChangeSchema.parse(req.body);
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user || !await bcrypt.compare(input.currentPassword, user.passwordHash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    user.passwordHash = await bcrypt.hash(input.newPassword, 12);
    await user.save();

    const revokedSessionIds = await revokeAllOtherSessions(req.user._id, req.sessionId);
    for (const sessionId of revokedSessionIds) disconnectSessionSockets(sessionId);

    return res.json({ message: 'Password changed. Other sessions were signed out.' });
  } catch (error) {
    if (error?.name === 'ZodError') {
      return res.status(400).json(validationResponse(error));
    }
    return next(error);
  }
});

export default router;
