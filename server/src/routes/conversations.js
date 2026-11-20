import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { getPrivateConversation } from '../services/conversation.js';
import { Message } from '../models/Message.js';
import { serializeMessage } from '../services/messages.js';
import { User } from '../models/User.js';
import { env } from '../config/env.js';

const router = Router();
router.use(authenticate);

router.get('/', async (_req, res, next) => {
  try {
    const conversation = await getPrivateConversation();
    const otherUsername = env.allowedAccounts.find((account) => account.username !== _req.user.username)?.username;
    const account = await User.findOne({ username: otherUsername }).select('_id displayName profilePicture isOnline lastSeen');
    const otherUser = account ? {
      _id: String(account._id),
      displayName: account.displayName,
      profilePicture: account.profilePicture,
      isOnline: account.isOnline,
      lastSeen: account.lastSeen
    } : null;
    res.json({ conversation: { _id: String(conversation._id), participants: conversation.participants }, otherUser });
  } catch (error) {
    next(error);
  }
});

router.get('/:id/messages', async (req, res, next) => {
  try {
    const conversation = await getPrivateConversation();
    if (String(conversation._id) !== req.params.id
      || !conversation.participants.some((participant) => String(participant) === String(req.user._id))) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }

    const query = z.object({
      before: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(40)
    }).parse(req.query);
    const filter = { conversationId: conversation._id };
    if (query.before) {
      if (!/^[a-f\d]{24}$/i.test(query.before)) return res.status(400).json({ error: 'Invalid message cursor.' });
      const cursor = await Message.findOne({ _id: query.before, conversationId: conversation._id }).select('createdAt');
      if (!cursor) return res.status(400).json({ error: 'Invalid message cursor.' });
      filter.$or = [
        { createdAt: { $lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }
      ];
    }

    const descending = await Message.find(filter).sort({ createdAt: -1, _id: -1 }).limit(query.limit);
    res.json({
      messages: descending.reverse().map(serializeMessage),
      hasMore: descending.length === query.limit,
      nextCursor: descending.length ? String(descending[0]._id) : null
    });
  } catch (error) {
    next(error);
  }
});

export default router;
