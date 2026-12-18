import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { serializeMessageWithReply } from './messages.js';
import { getMessageHistoryCutoff, getUserHistoryCutoff, visibleMessagesFilter } from './messageVisibility.js';
import { getEffectivePreferences, serializeUserForViewer } from './privacy.js';

export async function serializeConversationSummary(conversation, userId) {
  const otherUserId = conversation.participants.find((participant) => String(participant) !== String(userId));
  if (!otherUserId) return null;

  const visibleFilter = visibleMessagesFilter(conversation, userId);
  const [account, lastMessage, unreadCount, preferences] = await Promise.all([
    User.findById(otherUserId).select('_id username displayName profilePicture isOnline lastSeen'),
    Message.findOne(visibleFilter).sort({ createdAt: -1, _id: -1 }),
    Message.countDocuments({
      ...visibleFilter,
      senderId: { $ne: userId },
      status: { $ne: 'read' }
    }),
    getEffectivePreferences(otherUserId)
  ]);
  if (!account) return null;

  const personalCutoff = getUserHistoryCutoff(conversation, userId);
  return {
    _id: String(conversation._id),
    otherUser: serializeUserForViewer(account, userId, preferences),
    lastMessage: lastMessage ? await serializeMessageWithReply(
      lastMessage,
      userId,
      conversation,
      { recipientReadReceiptsEnabled: preferences.privacy.readReceipts }
    ) : null,
    lastMessageAt: lastMessage?.createdAt ?? null,
    unreadCount,
    historyCutoffAt: getMessageHistoryCutoff(conversation, userId),
    historyHidden: Boolean(personalCutoff
      && !lastMessage
      && (!conversation.bothHistoryCutoff || personalCutoff > conversation.bothHistoryCutoff))
  };
}

export async function listConversationSummaries(userId) {
  const conversations = await Conversation.find({
    participants: userId,
    $expr: { $eq: [{ $size: '$participants' }, 2] }
  });
  const summaries = (await Promise.all(conversations.map((conversation) => (
    serializeConversationSummary(conversation, userId)
  )))).filter(Boolean);

  return summaries.sort((left, right) => (
    new Date(right.lastMessageAt ?? 0) - new Date(left.lastMessageAt ?? 0)
    || right._id.localeCompare(left._id)
  ));
}
