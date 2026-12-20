import { Group } from '../models/Group.js';
import { GroupMessage } from '../models/GroupMessage.js';
import { User } from '../models/User.js';
import { getEffectivePreferencesForUsers, serializeUserForViewer } from './privacy.js';
import { assertGroupPermission, requireActiveGroup, groupError } from './groups.js';

export async function createGroupMessage({ groupId, senderId, input }) {
  const group = await requireActiveGroup(groupId, senderId);
  assertGroupPermission(group, senderId, 'send');
  let replyTo = null;
  if (input.replyTo) {
    replyTo = await GroupMessage.findOne({
      _id: input.replyTo,
      groupId: group._id,
      deletedAt: null
    });
    if (!replyTo) throw groupError('Reply target not found.', 404);
  }

  let message;
  try {
    message = await GroupMessage.create({
      groupId: group._id,
      senderId,
      type: input.type,
      text: input.text ?? '',
      imageUrl: input.imageUrl ?? '',
      imagePublicId: input.imagePublicId ?? '',
      replyTo: replyTo?._id ?? null,
      clientMessageId: input.clientMessageId
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    message = await GroupMessage.findOne({
      groupId: group._id,
      senderId,
      clientMessageId: input.clientMessageId
    });
    if (!message) throw error;
    return message;
  }

  await Group.updateOne({
    _id: group._id,
    deletedAt: null,
    'members.userId': senderId,
    $or: [
      { lastMessageAt: null },
      { lastMessageAt: { $lte: message.createdAt } }
    ]
  }, {
    $set: { lastMessageId: message._id, lastMessageAt: message.createdAt }
  });
  return message;
}

export async function serializeGroupMessages(messages, viewerId, groupId) {
  if (!messages.length) return [];
  const replyIds = [...new Set(messages.map((message) => message.replyTo).filter(Boolean).map(String))];
  const replies = replyIds.length
    ? await GroupMessage.find({ _id: { $in: replyIds }, groupId }).select(
      '_id senderId type text deletedAt'
    ).lean()
    : [];
  const messagesById = new Map(replies.map((message) => [String(message._id), message]));
  const senderIds = [...new Set([
    ...messages.map((message) => String(message.senderId)),
    ...replies.map((message) => String(message.senderId))
  ])];
  const [users, preferences] = await Promise.all([
    User.find({ _id: { $in: senderIds } }).select('_id username displayName profilePicture isOnline lastSeen'),
    getEffectivePreferencesForUsers(senderIds)
  ]);
  const usersById = new Map(users.map((user) => [String(user._id), user]));
  const profileFor = (userId) => {
    const user = usersById.get(String(userId));
    if (!user) return null;
    const profile = serializeUserForViewer(user, viewerId, preferences.get(String(userId)));
    return {
      _id: profile._id,
      username: profile.username,
      displayName: profile.displayName,
      profilePicture: profile.profilePicture
    };
  };

  return messages.map((message) => {
    const reply = message.replyTo ? messagesById.get(String(message.replyTo)) : null;
    return {
      _id: String(message._id),
      groupId: String(message.groupId),
      senderId: String(message.senderId),
      sender: profileFor(message.senderId),
      type: message.type,
      text: message.deletedAt ? '' : message.text,
      imageUrl: message.deletedAt ? '' : message.imageUrl,
      isEdited: message.isEdited,
      editedAt: message.editedAt,
      deletedAt: message.deletedAt,
      replyTo: reply ? {
        _id: String(reply._id),
        senderId: String(reply.senderId),
        sender: profileFor(reply.senderId),
        type: reply.type,
        text: reply.deletedAt ? '' : reply.text,
        deleted: Boolean(reply.deletedAt)
      } : null,
      reactions: (message.reactions ?? []).map((reaction) => ({
        userId: String(reaction.userId),
        emoji: reaction.emoji
      })),
      clientMessageId: message.clientMessageId,
      createdAt: message.createdAt,
      updatedAt: message.updatedAt
    };
  });
}
