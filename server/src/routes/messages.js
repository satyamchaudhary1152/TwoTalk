import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { assertConversationAccess } from '../services/conversation.js';
import {
  assertReplyTarget,
  createMessage,
  refreshConversationLatest,
  serializeMessageWithReply
} from '../services/messages.js';
import { Message } from '../models/Message.js';
import { Conversation } from '../models/Conversation.js';
import { isMessageVisibleToUser, visibleMessagesFilter } from '../services/messageVisibility.js';
import { emitToConversation, emitToUser, isUserConnected } from '../sockets/index.js';
import { readReceiptsEnabled } from '../services/privacy.js';

const router = Router();
router.use(authenticate);
const allowedReactions = ['❤️', '😂', '😍', '👍', '😢', '🔥', '👏'];
const objectIdPattern = /^[a-f\d]{24}$/i;
const deleteScopeSchema = z.object({ scope: z.enum(['me', 'both']) }).strict();
const editMessageSchema = z.object({ text: z.string().trim().min(1).max(5000) }).strict();

const newMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    conversationId: z.string().regex(objectIdPattern),
    text: z.string().trim().min(1).max(5000),
    replyTo: z.string().regex(objectIdPattern).optional(),
    clientMessageId: z.string().min(1).max(100)
  }).strict(),
  z.object({
    type: z.literal('image'),
    conversationId: z.string().regex(objectIdPattern),
    text: z.string().max(1000).optional().default(''),
    replyTo: z.string().regex(objectIdPattern).optional(),
    clientMessageId: z.string().min(1).max(100),
    imageUrl: z.string().url().refine((value) => {
      try { return new URL(value).hostname === 'res.cloudinary.com'; } catch { return false; }
    }, 'Image must be hosted by Cloudinary.'),
    imagePublicId: z.string().startsWith('twotalk/').max(200)
  }).strict()
]);

router.post('/', async (req, res, next) => {
  try {
    const input = newMessageSchema.parse(req.body);
    const conversation = await assertConversationAccess(input.conversationId, req.user._id);
    const replyTarget = await assertReplyTarget(conversation, req.user._id, input.replyTo);
    const recipientId = conversation.participants.find((id) => String(id) !== String(req.user._id));
    const message = await createMessage({
      conversation,
      senderId: req.user._id,
      type: input.type,
      text: input.text,
      image: input.type === 'image' ? { url: input.imageUrl, publicId: input.imagePublicId } : null,
      replyTo: replyTarget?._id ?? null,
      clientMessageId: input.clientMessageId,
      status: isUserConnected(recipientId) ? 'delivered' : 'sent'
    });
    const currentConversation = await Conversation.findById(conversation._id)
      .select('participants historyCutoffs bothHistoryCutoff');
    if (!isMessageVisibleToUser(message, currentConversation, req.user._id)) {
      return res.status(409).json({ error: 'This message is no longer available.' });
    }
    const serialized = await serializeMessageWithReply(message, req.user._id, currentConversation);
    if (isMessageVisibleToUser(message, currentConversation, recipientId)) {
      emitToUser(recipientId, 'receive_message', await serializeMessageWithReply(message, recipientId, currentConversation));
    }
    res.status(201).json({ message: serialized });
  } catch (error) {
    next(error);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    if (!objectIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid message ID.' });
    const { text } = editMessageSchema.parse(req.body);
    const target = await Message.findById(req.params.id)
      .select('conversationId senderId type deletedForBothAt');
    if (!target) return res.status(404).json({ error: 'Message not found.' });
    const conversation = await assertConversationAccess(target.conversationId, req.user._id);
    if (String(target.senderId) !== String(req.user._id)) {
      return res.status(403).json({ error: 'You can only edit your own messages.' });
    }
    if (target.deletedForBothAt) return res.status(404).json({ error: 'Message not found.' });
    if (target.type !== 'text') return res.status(400).json({ error: 'Only text messages can be edited.' });

    const message = await Message.findOneAndUpdate({
      ...visibleMessagesFilter(conversation, req.user._id),
      _id: req.params.id,
      senderId: req.user._id,
      type: 'text',
      deletedForBothAt: null
    }, {
      $set: { text, isEdited: true, editedAt: new Date() }
    }, { new: true, runValidators: true });
    if (!message) return res.status(404).json({ error: 'Message not found.' });

    const currentConversation = await Conversation.findById(conversation._id)
      .select('participants historyCutoffs bothHistoryCutoff');
    if (!isMessageVisibleToUser(message, currentConversation, req.user._id)) {
      return res.status(404).json({ error: 'Message not found.' });
    }
    const serialized = await serializeMessageWithReply(message, req.user._id, currentConversation);
    for (const participantId of conversation.participants) {
      if (isMessageVisibleToUser(message, currentConversation, participantId)) {
        const participantMessage = String(participantId) === String(req.user._id)
          ? serialized
          : await serializeMessageWithReply(message, participantId, currentConversation);
        emitToUser(participantId, 'message_edited', participantMessage);
      }
    }
    return res.json({ message: serialized });
  } catch (error) {
    next(error);
  }
});

router.patch('/:id/read', async (req, res, next) => {
  try {
    if (!objectIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid message ID.' });
    const target = await Message.findById(req.params.id).select('conversationId');
    if (!target) return res.status(404).json({ error: 'Message not found.' });
    const conversation = await assertConversationAccess(target.conversationId, req.user._id);
    const exposeReadReceipts = await readReceiptsEnabled(req.user._id);
    const visibleFilter = {
      ...visibleMessagesFilter(conversation, req.user._id),
      _id: req.params.id
    };
    const message = await Message.findOneAndUpdate({
      ...visibleFilter,
      senderId: { $ne: req.user._id },
      status: { $ne: 'read' }
    }, { $set: { status: 'read' } }, { new: true });
    if (!message) {
      const existing = await Message.findOne(visibleFilter);
      if (!existing) return res.status(404).json({ error: 'Message not found.' });
      if (String(existing.senderId) === String(req.user._id)) {
        return res.status(400).json({ error: 'You cannot mark your own message as read.' });
      }
      return res.json({
        messageId: String(existing._id),
        status: existing.status,
        readerId: String(req.user._id),
        changed: false
      });
    }
    const payload = {
      conversationId: String(conversation._id),
      messageId: String(message._id),
      status: message.status,
      readerId: String(req.user._id),
      changed: true
    };
    if (exposeReadReceipts) {
      emitToConversation(conversation, 'message_read', payload);
    } else {
      emitToUser(req.user._id, 'message_read', payload);
    }
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

router.post('/:id/reactions', async (req, res, next) => {
  try {
    if (!objectIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid message ID.' });
    const { emoji } = z.object({ emoji: z.enum(allowedReactions) }).strict().parse(req.body);
    const target = await Message.findById(req.params.id).select('conversationId');
    if (!target) return res.status(404).json({ error: 'Message not found.' });
    const conversation = await assertConversationAccess(target.conversationId, req.user._id);
    const message = await Message.findOne({
      ...visibleMessagesFilter(conversation, req.user._id),
      _id: req.params.id
    });
    if (!message) return res.status(404).json({ error: 'Message not found.' });
    const existing = message.reactions.find((reaction) => String(reaction.userId) === String(req.user._id));
    if (existing?.emoji === emoji) message.reactions = message.reactions.filter((reaction) => String(reaction.userId) !== String(req.user._id));
    else if (existing) existing.emoji = emoji;
    else message.reactions.push({ userId: req.user._id, emoji });
    await message.save();
    const [currentMessage, currentConversation] = await Promise.all([
      Message.findById(message._id),
      Conversation.findById(conversation._id).select('participants historyCutoffs bothHistoryCutoff')
    ]);
    if (!isMessageVisibleToUser(currentMessage, currentConversation, req.user._id)) {
      return res.status(404).json({ error: 'Message not found.' });
    }
    const payload = await serializeMessageWithReply(currentMessage, req.user._id, currentConversation);
    for (const participantId of conversation.participants) {
      if (isMessageVisibleToUser(currentMessage, currentConversation, participantId)) {
        const participantMessage = String(participantId) === String(req.user._id)
          ? payload
          : await serializeMessageWithReply(currentMessage, participantId, currentConversation);
        emitToUser(participantId, 'message_reaction', participantMessage);
      }
    }
    res.json({ message: payload });
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (!objectIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid message ID.' });
    const { scope } = deleteScopeSchema.parse(req.body);
    const target = await Message.findById(req.params.id).select('conversationId');
    if (!target) return res.status(404).json({ error: 'Message not found.' });
    const conversation = await assertConversationAccess(target.conversationId, req.user._id);
    const visibleFilter = {
      ...visibleMessagesFilter(conversation, req.user._id),
      _id: req.params.id
    };

    if (scope === 'me') {
      const hidden = await Message.findOneAndUpdate(
        visibleFilter,
        { $addToSet: { hiddenFor: req.user._id } },
        { new: true }
      ).select('_id senderId status');
      if (!hidden) return res.status(404).json({ error: 'Message not found.' });
      const payload = {
        conversationId: String(conversation._id),
        messageId: String(hidden._id),
        userId: String(req.user._id),
        senderId: String(hidden.senderId),
        status: hidden.status
      };
      emitToUser(req.user._id, 'message_hidden_for_user', payload);
      return res.json(payload);
    }

    const deletedForBothAt = new Date();
    const deleted = await Message.findOneAndUpdate(
      { ...visibleFilter, deletedForBothAt: null },
      { $set: { deletedForBothAt } },
      { new: true }
    ).select('_id senderId status');
    if (!deleted) return res.status(404).json({ error: 'Message not found.' });
    await refreshConversationLatest(conversation._id, deleted._id);
    const payload = {
      conversationId: String(conversation._id),
      messageId: String(deleted._id),
      senderId: String(deleted.senderId),
      status: deleted.status
    };
    emitToConversation(conversation, 'message_deleted_for_both', payload);
    return res.json(payload);
  } catch (error) {
    next(error);
  }
});

export default router;
