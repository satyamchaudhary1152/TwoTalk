import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import {
  clearAllHistoryForUser,
  clearHistoryForBoth,
  clearHistoryForUser,
  getPrivateConversation,
  assertConversationAccess
} from '../services/conversation.js';
import { Message } from '../models/Message.js';
import { serializeMessage } from '../services/messages.js';
import {
  getMessageHistoryCutoff,
  getUserHistoryCutoff,
  visibleMessagesFilter
} from '../services/messageVisibility.js';
import { User } from '../models/User.js';
import { emitToConversation, emitToUser } from '../sockets/index.js';

const router = Router();
router.use(authenticate);
const objectIdPattern = /^[a-f\d]{24}$/i;
const deleteScopeSchema = z.object({ scope: z.enum(['me', 'both']) }).strict();

router.get('/', async (req, res, next) => {
  try {
    const conversation = await getPrivateConversation();
    await assertConversationAccess(conversation._id, req.user._id);
    const otherUserId = conversation.participants.find((participant) => String(participant) !== String(req.user._id));
    const account = await User.findById(otherUserId).select('_id displayName profilePicture isOnline lastSeen');
    if (!account) throw new Error('The other authorized account is unavailable.');
    const otherUser = account ? {
      _id: String(account._id),
      displayName: account.displayName,
      profilePicture: account.profilePicture,
      isOnline: account.isOnline,
      lastSeen: account.lastSeen
    } : null;
    const visibleFilter = visibleMessagesFilter(conversation, req.user._id);
    const personalCutoff = getUserHistoryCutoff(conversation, req.user._id);
    const [lastMessage, unreadCount] = await Promise.all([
      Message.findOne(visibleFilter).sort({ createdAt: -1, _id: -1 }),
      Message.countDocuments({
        ...visibleFilter,
        senderId: { $ne: req.user._id },
        status: { $ne: 'read' }
      })
    ]);
    res.json({
      conversations: [{
        _id: String(conversation._id),
        participants: conversation.participants.map(String),
        otherUser,
        lastMessage: lastMessage ? serializeMessage(lastMessage) : null,
        lastMessageAt: lastMessage?.createdAt ?? null,
        unreadCount,
        historyCutoffAt: getMessageHistoryCutoff(conversation, req.user._id),
        historyHidden: Boolean(personalCutoff
          && !lastMessage
          && (!conversation.bothHistoryCutoff || personalCutoff > conversation.bothHistoryCutoff))
      }]
    });
  } catch (error) {
    next(error);
  }
});

router.patch('/:id/read', async (req, res, next) => {
  try {
    const conversation = await getPrivateConversation();
    if (String(conversation._id) !== req.params.id) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    await assertConversationAccess(conversation._id, req.user._id);
    const result = await Message.updateMany({
      ...visibleMessagesFilter(conversation, req.user._id),
      senderId: { $ne: req.user._id },
      status: { $ne: 'read' }
    }, { $set: { status: 'read' } });
    const payload = {
      conversationId: String(conversation._id),
      readerId: String(req.user._id),
      markedCount: result.modifiedCount
    };
    if (result.modifiedCount > 0) emitToConversation(conversation, 'conversation_read', payload);
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (!objectIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid conversation ID.' });
    const { scope } = deleteScopeSchema.parse(req.body);
    const conversation = await getPrivateConversation();
    if (String(conversation._id) !== req.params.id) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    await assertConversationAccess(conversation._id, req.user._id);

    if (scope === 'me') {
      const cutoffAt = await clearHistoryForUser(conversation, req.user._id);
      const payload = {
        conversationId: String(conversation._id),
        userId: String(req.user._id),
        cutoffAt
      };
      emitToUser(req.user._id, 'conversation_history_hidden', payload);
      return res.json(payload);
    }

    const cutoffAt = await clearHistoryForBoth(conversation);
    const payload = { conversationId: String(conversation._id), actorId: String(req.user._id), cutoffAt };
    emitToConversation(conversation, 'conversation_history_cleared', payload);
    return res.json(payload);
  } catch (error) {
    next(error);
  }
});

router.delete('/', async (req, res, next) => {
  try {
    if (req.body && Object.keys(req.body).length) {
      return res.status(400).json({ error: 'This endpoint only supports deleting for the current user.' });
    }
    const { cutoffAt: requestedCutoffAt, conversations } = await clearAllHistoryForUser(req.user._id);
    const conversationIds = conversations.map((conversation) => String(conversation._id));
    for (const conversation of conversations) {
      const conversationId = String(conversation._id);
      emitToUser(req.user._id, 'conversation_history_hidden', {
        conversationId,
        userId: String(req.user._id),
        cutoffAt: conversation.cutoffAt
      });
    }
    res.json({ conversationIds, cutoffAt: conversations[0]?.cutoffAt ?? requestedCutoffAt });
  } catch (error) {
    next(error);
  }
});

router.get('/:id/messages', async (req, res, next) => {
  try {
    if (!objectIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid conversation ID.' });
    const conversation = await getPrivateConversation();
    if (String(conversation._id) !== req.params.id) {
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    await assertConversationAccess(conversation._id, req.user._id);

    const query = z.object({
      before: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(40)
    }).parse(req.query);
    const filter = visibleMessagesFilter(conversation, req.user._id);
    if (query.before) {
      if (!/^[a-f\d]{24}$/i.test(query.before)) return res.status(400).json({ error: 'Invalid message cursor.' });
      const cursor = await Message.findOne({ ...filter, _id: query.before }).select('createdAt');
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
