import { Conversation } from '../models/Conversation.js';
import { User } from '../models/User.js';
import { env } from '../config/env.js';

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
