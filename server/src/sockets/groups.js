import { z } from 'zod';
import { User } from '../models/User.js';
import { createGroupMessage, serializeGroupMessages } from '../services/groupMessages.js';
import { requireActiveGroup } from '../services/groups.js';

const objectIdPattern = /^[a-f\d]{24}$/i;
const groupJoinSchema = z.object({ groupId: z.string().regex(objectIdPattern) }).strict();
const sendGroupMessageSchema = z.object({
  groupId: z.string().regex(objectIdPattern),
  text: z.string().trim().min(1).max(5000),
  replyTo: z.string().regex(objectIdPattern).optional(),
  clientMessageId: z.string().min(1).max(100)
}).strict();

function acknowledge(callback, response) {
  if (typeof callback === 'function') callback(response);
}

export function registerGroupHandlers({ socket, user, emitToGroup }) {
  const userId = String(user._id);
  socket.data.activeGroupId = null;
  socket.data.lastGroupMessageAt = null;
  socket.data.lastGroupMessageId = null;

  socket.on('group_join', async (raw, callback) => {
    try {
      const { groupId } = groupJoinSchema.parse(raw);
      const group = await requireActiveGroup(groupId, user._id);
      if (socket.data.activeGroupId && socket.data.activeGroupId !== groupId) {
        emitToGroup(socket.data.activeGroupId, 'group_typing_stop', {
          groupId: socket.data.activeGroupId,
          userId
        });
        await socket.leave(`group:${socket.data.activeGroupId}`);
      }
      await socket.join(`group:${groupId}`);
      socket.data.activeGroupId = groupId;
      const users = await User.find({
        _id: { $in: group.members.map((member) => member.userId) }
      }).select('_id isOnline lastSeen');
      socket.emit('group_presence_snapshot', {
        groupId,
        members: users.map((member) => ({
          userId: String(member._id),
          isOnline: Boolean(member.isOnline),
          lastSeen: member.lastSeen
        }))
      });
      emitToGroup(groupId, 'group_presence_updated', {
        groupId,
        userId,
        isOnline: true
      });
      acknowledge(callback, { ok: true, groupId });
    } catch (error) {
      acknowledge(callback, { error: error.status === 404 ? 'Group access denied.' : 'Unable to join this group.' });
    }
  });

  socket.on('group_leave', async (raw, callback) => {
    try {
      const { groupId } = groupJoinSchema.parse(raw);
      if (socket.data.activeGroupId !== groupId) {
        acknowledge(callback, { ok: true });
        return;
      }
      emitToGroup(groupId, 'group_typing_stop', { groupId, userId });
      await socket.leave(`group:${groupId}`);
      socket.data.activeGroupId = null;
      acknowledge(callback, { ok: true });
    } catch {
      acknowledge(callback, { error: 'Invalid group ID.' });
    }
  });

  socket.on('group_send_message', async (raw, callback) => {
    try {
      const input = sendGroupMessageSchema.parse(raw);
      if (socket.data.activeGroupId !== input.groupId || !socket.rooms.has(`group:${input.groupId}`)) {
        acknowledge(callback, { error: 'Join this group before sending a message.' });
        return;
      }
      if (
        socket.data.lastGroupMessageId !== input.clientMessageId
        && socket.data.lastGroupMessageAt
        && Date.now() - socket.data.lastGroupMessageAt < 350
      ) {
        acknowledge(callback, { error: 'Please wait before sending another message.' });
        return;
      }
      const message = await createGroupMessage({
        groupId: input.groupId,
        senderId: user._id,
        input: { ...input, type: 'text' }
      });
      socket.data.lastGroupMessageAt = Date.now();
      socket.data.lastGroupMessageId = input.clientMessageId;
      const [serialized] = await serializeGroupMessages([message], user._id, input.groupId);
      emitToGroup(input.groupId, 'group_message_created', serialized);
      acknowledge(callback, { message: serialized });
    } catch (error) {
      acknowledge(callback, {
        error: error.name === 'ZodError'
          ? 'Invalid group message.'
          : error.status === 404
            ? 'Group or reply target not found.'
            : 'Message could not be sent.'
      });
    }
  });

  socket.on('group_typing_start', async () => {
    const groupId = socket.data.activeGroupId;
    if (!groupId || !socket.rooms.has(`group:${groupId}`)) return;
    try {
      await requireActiveGroup(groupId, user._id);
      emitToGroup(groupId, 'group_typing_start', { groupId, userId });
    } catch {
      void socket.leave(`group:${groupId}`);
      socket.data.activeGroupId = null;
    }
  });

  socket.on('group_typing_stop', () => {
    const groupId = socket.data.activeGroupId;
    if (groupId && socket.rooms.has(`group:${groupId}`)) {
      emitToGroup(groupId, 'group_typing_stop', { groupId, userId });
    }
  });

  socket.on('disconnect', () => {
    const groupId = socket.data.activeGroupId;
    if (groupId) {
      emitToGroup(groupId, 'group_typing_stop', { groupId, userId });
    }
  });
}
