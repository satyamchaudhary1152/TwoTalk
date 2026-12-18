import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import {
  clearAllHistoryForUser,
  clearHistoryForBoth,
  clearHistoryForUser,
  assertConversationAccess,
  startOrGetPrivateConversation
} from '../services/conversation.js';
import { listConversationSummaries, serializeConversationSummary } from '../services/conversationSummaries.js';
import { Message } from '../models/Message.js';
import { populateReplyTargets, serializeMessageWithReply } from '../services/messages.js';
import {
  visibleMessagesFilter
} from '../services/messageVisibility.js';
import { emitToConversation, emitToUser } from '../sockets/index.js';
import { getEffectivePreferences, readReceiptsEnabled } from '../services/privacy.js';

const router = Router();
router.use(authenticate);
const objectIdPattern = /^[a-f\d]{24}$/i;
const deleteScopeSchema = z.object({ scope: z.enum(['me', 'both']) }).strict();
const startConversationSchema = z.object({
  userId: z.string().regex(objectIdPattern, 'Invalid user ID.')
}).strict();

router.get('/', async (req, res, next) => {
  try {
    const conversations = await listConversationSummaries(req.user._id);
    res.json({ conversations });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { userId } = startConversationSchema.parse(req.body);
    const conversation = await startOrGetPrivateConversation(req.user._id, userId);
    const summary = await serializeConversationSummary(conversation, req.user._id);
    if (!summary) return res.status(404).json({ error: 'Conversation participant not found.' });
    res.status(200).json({ conversation: summary });
  } catch (error) {
    next(error);
  }
});

router.patch('/:id/read', async (req, res, next) => {
  try {
    const conversation = await assertConversationAccess(req.params.id, req.user._id);
    const exposeReadReceipts = await readReceiptsEnabled(req.user._id);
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
    if (result.modifiedCount > 0) {
      if (exposeReadReceipts) {
        emitToConversation(conversation, 'conversation_read', payload);
      } else {
        emitToUser(req.user._id, 'conversation_read', payload);
      }
    }
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (!objectIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid conversation ID.' });
    const { scope } = deleteScopeSchema.parse(req.body);
    const conversation = await assertConversationAccess(req.params.id, req.user._id);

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
    const conversation = await assertConversationAccess(req.params.id, req.user._id);

    const query = z.object({
      before: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(40)
    }).parse(req.query);
    const otherUserId = conversation.participants.find((id) => String(id) !== String(req.user._id));
    const otherPreferences = await getEffectivePreferences(otherUserId);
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
    await populateReplyTargets(descending);
    res.json({
      messages: await Promise.all(descending.reverse().map((message) => (
        serializeMessageWithReply(message, req.user._id, conversation, {
          recipientReadReceiptsEnabled: otherPreferences.privacy.readReceipts
        })
      ))),
      hasMore: descending.length === query.limit,
      nextCursor: descending.length ? String(descending[0]._id) : null
    });
  } catch (error) {
    next(error);
  }
});

export default router;
