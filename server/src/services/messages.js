import { Message } from '../models/Message.js';

export async function createMessage({ conversation, senderId, type, text = '', image = null, clientMessageId, status = 'sent' }) {
  const existing = await Message.findOne({ senderId, clientMessageId });
  if (existing) return existing;

  let message;
  try {
    message = await Message.create({
      conversationId: conversation._id,
      senderId,
      type,
      text,
      imageUrl: image?.url ?? '',
      imagePublicId: image?.publicId ?? '',
      clientMessageId,
      status
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const duplicate = await Message.findOne({ senderId, clientMessageId });
    if (!duplicate) throw error;
    return duplicate;
  }
  conversation.lastMessage = message._id;
  conversation.lastMessageAt = message.createdAt;
  await conversation.save();
  return message;
}

export async function createCallMessage({ conversation, call, status }) {
  const durationSeconds = call.connectedAt
    ? Math.max(0, Math.floor((Date.now() - call.connectedAt) / 1000))
    : 0;
  const message = await Message.findOneAndUpdate(
    { callId: call.callId },
    {
      $setOnInsert: {
        conversationId: conversation._id,
        senderId: call.callerId,
        type: 'call',
        callId: call.callId,
        callType: call.type,
        callStatus: status,
        durationSeconds,
        clientMessageId: `call:${call.callId}`
      }
    },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  );
  conversation.lastMessage = message._id;
  conversation.lastMessageAt = message.createdAt;
  await conversation.save();
  return message;
}

export function serializeMessage(message) {
  return {
    _id: String(message._id),
    conversationId: String(message.conversationId),
    senderId: String(message.senderId),
    type: message.type,
    text: message.text,
    imageUrl: message.imageUrl,
    callId: message.callId,
    callType: message.callType,
    callStatus: message.callStatus,
    durationSeconds: message.durationSeconds,
    status: message.status,
    reactions: message.reactions.map((reaction) => ({
      userId: String(reaction.userId),
      emoji: reaction.emoji
    })),
    clientMessageId: message.clientMessageId,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt
  };
}
