import { Conversation } from '../models/Conversation.js';
import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { getUserHistoryCutoff } from './messageVisibility.js';

export async function getPrivateConversation() {
  const allowedUsernames = (await User.find({ username: { $in: env.allowedAccounts.map((account) => account.username) } })
    .select('_id')).map((user) => user._id);
  if (allowedUsernames.length !== 2) throw new Error('Both authorized accounts must be created before the chat is available.');

  const pairKey = allowedUsernames.map(String).sort().join(':');
  let conversation = await Conversation.findOne({ pairKey });
  if (!conversation) {
    try {
      conversation = await Conversation.create({ pairKey, participants: allowedUsernames });
    } catch (error) {
      if (error?.name !== 'MongoServerError' || error.code !== 11000) throw error;
      conversation = await Conversation.findOne({ pairKey });
    }
  }
  const actualParticipants = conversation?.participants.map(String).sort().join(':');
  if (!conversation || actualParticipants !== pairKey) {
    throw new Error('The private conversation does not match the two authorized accounts.');
  }
  return conversation;
}

export async function assertConversationAccess(conversationId, userId) {
  const conversation = await Conversation.findOne({
    _id: conversationId,
    participants: userId,
    $expr: { $eq: [{ $size: '$participants' }, 2] }
  });
  if (!conversation) {
    const error = new Error('Conversation not found.');
    error.status = 404;
    throw error;
  }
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
