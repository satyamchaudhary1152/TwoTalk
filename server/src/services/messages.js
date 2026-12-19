import { Message } from '../models/Message.js';
import { Conversation } from '../models/Conversation.js';
import { nextMessageCreatedAt } from './conversation.js';
import { isMessageVisibleToUser, visibleMessagesFilter } from './messageVisibility.js';
import { enqueuePrivateMessageNotification } from './pushNotifications.js';
import { canExposeReadReceipt } from './privacy.js';
import { isBlockedBetween } from './blocking.js';

async function queueMessageNotification(message, conversation) {
  try {
    await enqueuePrivateMessageNotification(message, conversation);
  } catch (error) {
    console.error('Unable to queue a message notification:', error?.name ?? 'PushError');
  }
}

async function ensureMessageIsAfterHistoryCutoffs(message) {
  let current = message;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const conversation = await Conversation.findById(current.conversationId).select('historyCutoffs bothHistoryCutoff');
    if (!conversation) throw new Error('The private conversation is unavailable.');
    const cutoffs = [
      ...(conversation.historyCutoffs?.values() ?? []),
      conversation.bothHistoryCutoff
    ].filter(Boolean);
    const latestCutoff = cutoffs.reduce((latest, cutoff) => cutoff > latest ? cutoff : latest, new Date(0));
    if (current.createdAt > latestCutoff) return current;

    const advanced = await Message.findOneAndUpdate(
      { _id: current._id, createdAt: current.createdAt },
      { $set: { createdAt: new Date(latestCutoff.getTime() + 1) } },
      { new: true }
    );
    current = advanced ?? await Message.findById(current._id);
    if (!current) throw new Error('The message could not be updated.');
  }
  throw new Error('Unable to place the message after the conversation history cutoff.');
}

async function updateConversationLatest(conversation, message) {
  await Conversation.updateOne({
    _id: conversation._id,
    $and: [
      { $or: [{ bothHistoryCutoff: null }, { bothHistoryCutoff: { $lt: message.createdAt } }] },
      { $or: [{ lastMessageAt: null }, { lastMessageAt: { $lte: message.createdAt } }] }
    ]
  }, {
    $set: { lastMessage: message._id, lastMessageAt: message.createdAt }
  });
}

export async function createMessage({
  conversation,
  senderId,
  type,
  text = '',
  image = null,
  replyTo = null,
  clientMessageId,
  status = 'sent'
}) {

  const recipientId = conversation.participants.find(
    (id) => String(id) !== String(senderId)
  );

  if (recipientId && await isBlockedBetween(senderId, recipientId)) {
    const error = new Error('Message could not be sent.');
    error.status = 403;
    throw error;
  }

  const existing = await Message.findOne({ senderId, clientMessageId });
  if (existing) {
    if (String(existing.conversationId) === String(conversation._id)) {
      await queueMessageNotification(existing, conversation);
    }
    return existing;
  }

  const createdAt = await nextMessageCreatedAt(conversation._id);
  let message;
  try {
    message = await Message.create({
      conversationId: conversation._id,
      senderId,
      replyTo,
      createdAt,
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
    if (String(duplicate.conversationId) === String(conversation._id)) {
      await queueMessageNotification(duplicate, conversation);
    }
    return duplicate;
  }
  message = await ensureMessageIsAfterHistoryCutoffs(message);
  await updateConversationLatest(conversation, message);
  await queueMessageNotification(message, conversation);
  return message;
}

export async function assertReplyTarget(conversation, userId, replyToId) {
  if (!replyToId) return null;
  const target = await Message.findOne({
    ...visibleMessagesFilter(conversation, userId),
    _id: replyToId
  }).select('_id type');
  if (!target) {
    throw Object.assign(new Error('Reply target is no longer available.'), { status: 404 });
  }
  if (target.type === 'call') {
    throw Object.assign(new Error('Call records cannot be replied to.'), { status: 400 });
  }
  return target;
}

export async function populateReplyTargets(messages) {
  return Message.populate(messages, {
    path: 'replyTo',
    select: 'senderId type text deletedForBothAt hiddenFor createdAt conversationId'
  });
}

export async function serializeMessageWithReply(message, userId = null, conversation = null, options = {}) {
  const replyToId = message?.replyTo
    ? String(message.replyTo._id ?? message.replyTo)
    : null;
  if (message?.replyTo && !(typeof message.replyTo === 'object' && message.replyTo.type)) {
    await populateReplyTargets(message);
  }
  const serialized = serializeMessage(message);
  if (!await canExposeReadReceipt(
    message,
    userId,
    conversation,
    options.recipientReadReceiptsEnabled
  )) {
    serialized.status = 'delivered';
  }
  if (replyToId && !message.replyTo) {
    serialized.replyTo = { _id: replyToId, deleted: true };
  } else if (replyToId && (
    (message.replyTo?.conversationId
      && String(message.replyTo.conversationId) !== String(message.conversationId))
    || (userId && conversation && !isMessageVisibleToUser(message.replyTo, conversation, userId))
  )) {
    serialized.replyTo = { _id: replyToId, deleted: true };
  }
  return serialized;
}

export async function createCallMessage({ conversation, call, status }) {
  const durationSeconds = call.connectedAt
    ? Math.max(0, Math.floor((Date.now() - call.connectedAt) / 1000))
    : 0;
  const createdAt = await nextMessageCreatedAt(conversation._id);
  const message = await Message.findOneAndUpdate(
    { callId: call.callId },
    {
      $setOnInsert: {
        conversationId: conversation._id,
        senderId: call.callerId,
        createdAt,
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
  const current = await ensureMessageIsAfterHistoryCutoffs(message);
  await updateConversationLatest(conversation, current);
  return current;
}

export async function refreshConversationLatest(conversationId, deletedMessageId) {
  const conversation = await Conversation.findById(conversationId).select('bothHistoryCutoff');
  if (!conversation) return;
  const visibleFilter = {
    conversationId,
    deletedForBothAt: null,
    ...(conversation.bothHistoryCutoff ? { createdAt: { $gt: conversation.bothHistoryCutoff } } : {})
  };
  const latest = await Message.findOne(visibleFilter).sort({ createdAt: -1, _id: -1 }).select('_id createdAt');
  await Conversation.updateOne(
    { _id: conversationId, lastMessage: deletedMessageId },
    { $set: { lastMessage: latest?._id ?? null, lastMessageAt: latest?.createdAt ?? null } }
  );
}

export function serializeMessage(message) {
  const replyTarget = message.replyTo;
  const populatedReplyTarget = replyTarget && typeof replyTarget === 'object' && replyTarget.type
    ? replyTarget
    : null;
  return {
    _id: String(message._id),
    conversationId: String(message.conversationId),
    senderId: String(message.senderId),
    replyTo: replyTarget ? {
      _id: String(populatedReplyTarget?._id ?? replyTarget),
      ...(populatedReplyTarget ? {
        senderId: String(populatedReplyTarget.senderId),
        type: populatedReplyTarget.type,
        text: populatedReplyTarget.text,
        deleted: Boolean(populatedReplyTarget.deletedForBothAt)
      } : {})
    } : null,
    type: message.type,
    text: message.text,
    isEdited: Boolean(message.isEdited),
    editedAt: message.editedAt ?? null,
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
