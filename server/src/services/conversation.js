import { Conversation } from '../models/Conversation.js';
import { User } from '../models/User.js';
import { getUserHistoryCutoff } from './messageVisibility.js';

const objectIdPattern = /^[a-f\d]{24}$/i;

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

function sortedPairKey(firstUserId, secondUserId) {
  return [String(firstUserId), String(secondUserId)].sort().join(':');
}

function assertConversationPair(conversation, pairKey) {
  const actualPairKey = conversation?.participants.map(String).sort().join(':');
  if (!conversation || actualPairKey !== pairKey || conversation.pairKey !== pairKey) {
    throw httpError('Conversation participant data is inconsistent.', 409);
  }
  return conversation;
}

export async function startOrGetPrivateConversation(userId, otherUserId) {
  const currentId = String(userId);
  const otherId = String(otherUserId);
  if (!objectIdPattern.test(currentId) || !objectIdPattern.test(otherId)) {
    throw httpError('Invalid user ID.', 400);
  }
  if (currentId === otherId) throw httpError('You cannot start a conversation with yourself.', 400);

  const users = await User.find({ _id: { $in: [currentId, otherId] } }).select('_id');
  if (new Set(users.map((user) => String(user._id))).size !== 2) {
    throw httpError('User not found.', 404);
  }

  const pairKey = sortedPairKey(currentId, otherId);
  let conversation = await Conversation.findOne({ pairKey });
  if (conversation) return assertConversationPair(conversation, pairKey);

  try {
    conversation = await Conversation.create({
      pairKey,
      participants: [currentId, otherId].sort()
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    conversation = await Conversation.findOne({ pairKey });
    if (!conversation) throw error;
  }
  return assertConversationPair(conversation, pairKey);
}

export async function assertConversationAccess(conversationId, userId) {
  const id = String(conversationId);
  if (!objectIdPattern.test(id)) throw httpError('Invalid conversation ID.', 400);
  const conversation = await Conversation.findOne({
    _id: id,
    participants: userId,
    $expr: { $eq: [{ $size: '$participants' }, 2] }
  });
  if (!conversation) throw httpError('Conversation not found.', 404);
  return conversation;
}

export async function clearHistoryForUser(conversation, userId) {
  const cutoffAt = new Date();
  const cutoffPath = `historyCutoffs.${String(userId)}`;
  await Conversation.updateOne(
    { _id: conversation._id, participants: userId },
    { $max: { [cutoffPath]: cutoffAt } }
  );
  const updated = await Conversation.findById(conversation._id).select('historyCutoffs bothHistoryCutoff');
  return getUserHistoryCutoff(updated, userId);
}

export async function clearAllHistoryForUser(userId) {
  const cutoffAt = new Date();
  const cutoffPath = `historyCutoffs.${String(userId)}`;
  await Conversation.updateMany(
    { participants: userId },
    { $max: { [cutoffPath]: cutoffAt } }
  );
  const conversations = await Conversation.find({ participants: userId }).select('_id historyCutoffs');
  return {
    cutoffAt,
    conversations: conversations.map((conversation) => ({
      _id: conversation._id,
      cutoffAt: getUserHistoryCutoff(conversation, userId)
    }))
  };
}

export async function clearHistoryForBoth(conversation) {
  const cutoffAt = new Date();
  await Conversation.updateOne(
    { _id: conversation._id },
    {
      $max: { bothHistoryCutoff: cutoffAt },
      $set: { lastMessage: null, lastMessageAt: null }
    }
  );
  const updated = await Conversation.findById(conversation._id).select('bothHistoryCutoff');
  return updated.bothHistoryCutoff;
}

export async function nextMessageCreatedAt(conversationId) {
  const conversation = await Conversation.findById(conversationId).select('historyCutoffs bothHistoryCutoff');
  const cutoffs = [
    ...(conversation?.historyCutoffs?.values() ?? []),
    conversation?.bothHistoryCutoff
  ].filter(Boolean);
  const latestCutoff = cutoffs.reduce((latest, cutoff) => cutoff > latest ? cutoff : latest, new Date(0));
  const now = new Date();
  return now > latestCutoff ? now : new Date(latestCutoff.getTime() + 1);
}
