import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { getPrivateConversation, assertConversationAccess } from '../services/conversation.js';
import { createMessage, serializeMessage } from '../services/messages.js';
import { Message } from '../models/Message.js';
import { emitToConversation, isUserConnected } from '../sockets/index.js';

const router = Router();
router.use(authenticate);
const allowedReactions = ['❤️', '😂', '😍', '👍', '😢', '🔥', '👏'];

const newMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    text: z.string().trim().min(1).max(5000),
    clientMessageId: z.string().min(1).max(100)
  }).strict(),
  z.object({
    type: z.literal('image'),
    text: z.string().max(1000).optional().default(''),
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
    const conversation = await getPrivateConversation();
    const recipientId = conversation.participants.find((id) => String(id) !== String(req.user._id));
    const message = await createMessage({
      conversation,
      senderId: req.user._id,
      type: input.type,
      text: input.text,
      image: input.type === 'image' ? { url: input.imageUrl, publicId: input.imagePublicId } : null,
      clientMessageId: input.clientMessageId,
      status: isUserConnected(recipientId) ? 'delivered' : 'sent'
    });
    const serialized = serializeMessage(message);
    emitToConversation(conversation, 'receive_message', serialized, String(req.user._id));
    res.status(201).json({ message: serialized });
  } catch (error) {
    next(error);
  }
});

router.patch('/:id/read', async (req, res, next) => {
  try {
    const conversation = await getPrivateConversation();
    await assertConversationAccess(conversation._id, req.user._id);
    const message = await Message.findOne({ _id: req.params.id, conversationId: conversation._id });
    if (!message) return res.status(404).json({ error: 'Message not found.' });
    if (String(message.senderId) === String(req.user._id)) return res.status(400).json({ error: 'You cannot mark your own message as read.' });
    message.status = 'read';
    await message.save();
    const payload = { messageId: String(message._id), status: message.status };
    emitToConversation(conversation, 'message_read', payload);
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

router.post('/:id/reactions', async (req, res, next) => {
  try {
    const { emoji } = z.object({ emoji: z.enum(allowedReactions) }).strict().parse(req.body);
    const conversation = await getPrivateConversation();
    await assertConversationAccess(conversation._id, req.user._id);
    const message = await Message.findOne({ _id: req.params.id, conversationId: conversation._id });
    if (!message) return res.status(404).json({ error: 'Message not found.' });
    const existing = message.reactions.find((reaction) => String(reaction.userId) === String(req.user._id));
    if (existing?.emoji === emoji) message.reactions = message.reactions.filter((reaction) => String(reaction.userId) !== String(req.user._id));
    else if (existing) existing.emoji = emoji;
    else message.reactions.push({ userId: req.user._id, emoji });
    await message.save();
    const payload = serializeMessage(message);
    emitToConversation(conversation, 'message_reaction', payload);
    res.json({ message: payload });
  } catch (error) {
    next(error);
  }
});

export default router;
