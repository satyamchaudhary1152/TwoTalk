import { Router } from 'express';
import { authenticate } from '../middleware/auth.js';
import { SyncPlaySession } from '../models/SyncPlaySession.js';
import { assertConversationAccess } from '../services/conversation.js';
import { serializeSyncPlaySession } from '../services/syncPlay.js';

const router = Router();
router.use(authenticate);

router.get('/sessions', async (req, res, next) => {
  try {
    const now = Date.now();
    const sessions = await SyncPlaySession.find({
      $or: [{ hostId: req.user._id }, { inviteeId: req.user._id }],
      status: { $in: ['invited', 'active'] },
      expiresAt: { $gt: new Date(now) }
    }).sort({ updatedAt: -1 }).limit(20);
    await Promise.all(sessions.map((session) => assertConversationAccess(session.conversationId, req.user._id)));
    res.json({ sessions: sessions.map((session) => serializeSyncPlaySession(session, now)) });
  } catch (error) {
    next(error);
  }
});

export default router;
