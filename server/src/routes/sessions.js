
import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { Session } from '../models/Session.js';
import { clearAuthCookie } from '../utils/cookies.js';
import {
  revokeSession,
  revokeAllOtherSessions
} from '../services/sessions.js';
import { disconnectSessionSockets } from '../sockets/index.js';

const router = Router();

router.use(authenticate);

// List active sessions for the authenticated account
router.get('/', async (req, res, next) => {
  try {
    const sessions = await Session.find({
      userId: req.user._id,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    })
      .select('sessionId userAgent createdAt lastActiveAt expiresAt')
      .sort({ lastActiveAt: -1 })
      .lean();

    return res.json({
      sessions: sessions.map((session) => ({
        sessionId: session.sessionId,
        userAgent: session.userAgent,
        createdAt: session.createdAt,
        lastActiveAt: session.lastActiveAt,
        expiresAt: session.expiresAt,
        isCurrent: session.sessionId === req.sessionId
      }))
    });
  } catch (error) {
    return next(error);
  }
});

// Revoke a specific session
router.delete('/:sessionId', async (req, res, next) => {
  try {
    const { sessionId } = req.params;

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
      return res.status(400).json({ error: 'Invalid session ID.' });
    }

    const revoked = await revokeSession(sessionId, req.user._id);

    if (!revoked) {
      return res.status(404).json({
        error: 'Session not found or already revoked.'
      });
    }

    disconnectSessionSockets(sessionId);

    const isCurrent = sessionId === req.sessionId;

    if (isCurrent) {
      clearAuthCookie(res);
    }

    return res.json({
      message: 'Session revoked successfully.',
      currentSession: isCurrent
    });
  } catch (error) {
    return next(error);
  }
});

// Revoke every other active session, preserving this session
router.post('/logout-others', async (req, res, next) => {
  try {
    const revokedSessionIds = await revokeAllOtherSessions(
      req.user._id,
      req.sessionId
    );

    for (const sessionId of revokedSessionIds) {
      disconnectSessionSockets(sessionId);
    }

    return res.json({
      message: 'Other sessions logged out successfully.',
      revokedCount: revokedSessionIds.length
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
