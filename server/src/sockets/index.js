import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { Conversation } from '../models/Conversation.js';
import { Group } from '../models/Group.js';
import { Message } from '../models/Message.js';
import { assertConversationAccess } from '../services/conversation.js';
import { assertReplyTarget, createMessage, serializeMessageWithReply } from '../services/messages.js';
import { isMessageVisibleToUser, visibleMessagesFilter } from '../services/messageVisibility.js';
import {
  getEffectivePreferences,
  getEffectivePreferencesForUsers,
  serializeUserForViewer
} from '../services/privacy.js';
import { socketUserIsAllowed } from '../middleware/auth.js';
import { isTrustedOrigin } from '../utils/origins.js';
import { registerCallHandlers, terminateCallForUser } from './calls.js';
import { registerSyncPlayHandlers } from './syncPlay.js';
import { registerGroupHandlers } from './groups.js';
import {
  registerActiveDeviceSocket,
  removeActiveDeviceSocket,
  updateActiveDeviceSocket
} from '../services/activeDevices.js';
import { findActiveSession } from '../services/sessions.js';

let io;
const userConnections = new Map();
const roomName = (conversationId) => `conversation:${conversationId}`;
const groupRoomName = (groupId) => `group:${groupId}`;
const userRoom = (userId) => `user:${userId}`;
const sessionRoom = (sessionId) => `session:${sessionId}`;
const acknowledge = (callback, response) => {
  if (typeof callback === 'function') callback(response);
};
const objectIdPattern = /^[a-f\d]{24}$/i;
const joinSchema = z.object({ conversationId: z.string().regex(objectIdPattern) }).strict();
const activeStateSchema = z.object({
  conversationId: z.string().regex(objectIdPattern).nullable(),
  visible: z.boolean()
}).strict();
const deviceIdSchema = z.string().uuid();
export const sendSchema = z.object({
  conversationId: z.string().regex(objectIdPattern),
  type: z.literal('text').default('text'),
  text: z.string().trim().min(1).max(5000),
  replyTo: z.string().regex(objectIdPattern).optional(),
  clientMessageId: z.string().min(1).max(100)
}).strict();

export function readCookie(header, name) {
  const match = header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

export function verifySocketJwt(token) {
  if (!token) throw new Error('Authentication required.');

  const payload = jwt.verify(token, env.JWT_SECRET, {
    algorithms: ['HS256']
  });

  if (
    typeof payload.sub !== 'string'
    || !objectIdPattern.test(payload.sub)
    || !deviceIdSchema.safeParse(payload.sid).success
  ) {
    throw new Error('Unauthorized connection.');
  }

  return payload;
}

export function emitToConversation(conversation, event, payload, exceptUserId = null) {
  if (!io) return;
  let room = io.to(roomName(String(conversation._id)));
  for (const participantId of conversation.participants) {
    room = room.to(userRoom(String(participantId)));
  }
  if (exceptUserId) room = room.except(userRoom(String(exceptUserId)));
  room.emit(event, payload);
}

export function emitToUser(userId, event, payload) {
  if (!io) return;
  io.to(userRoom(String(userId))).emit(event, payload);
}

export function emitToGroup(groupId, event, payload) {
  if (!io) return;
  io.to(groupRoomName(String(groupId))).emit(event, payload);
}

export async function emitPresenceForGroups(userId, isOnline) {
  if (!io) return;
  const groups = await Group.find({
    'members.userId': userId,
    deletedAt: null
  }).select('_id');
  for (const group of groups) {
    emitToGroup(group._id, 'group_presence_updated', {
      groupId: String(group._id),
      userId: String(userId),
      isOnline: Boolean(isOnline)
    });
  }
}

export async function removeUserFromGroupSockets(groupId, userId) {
  if (!io) return;
  await io.in(userRoom(String(userId))).socketsLeave(groupRoomName(String(groupId)));
  emitToUser(userId, 'group_access_revoked', { groupId: String(groupId) });
}

export async function removeGroupSockets(group) {
  if (!io) return;
  await io.in(groupRoomName(String(group._id))).socketsLeave(groupRoomName(String(group._id)));
  for (const member of group.members) {
    emitToUser(member.userId, 'group_access_revoked', { groupId: String(group._id) });
  }
}

export function isUserConnected(userId) {
  return userConnections.has(String(userId));
}

export function disconnectSessionSockets(sessionId) {
  if (!io || typeof sessionId !== 'string') return;

  io.in(sessionRoom(sessionId)).disconnectSockets(true);
}

async function visiblePresenceForViewer(userId, viewerId) {
  const [user, preferences] = await Promise.all([
    User.findById(userId).select('_id username displayName profilePicture isOnline lastSeen'),
    getEffectivePreferences(userId)
  ]);
  if (!user) return null;
  const profile = serializeUserForViewer(user, viewerId, preferences);
  return {
    userId: String(user._id),
    isOnline: profile.isOnline,
    lastSeen: profile.lastSeen
  };
}

async function emitPresenceForUser(userId, refreshProfile = false) {
  if (!io) return;
  const user = await User.findById(userId).select('_id username displayName profilePicture isOnline lastSeen');
  if (!user) return;
  const conversations = await Conversation.find({
    participants: user._id,
    $expr: { $eq: [{ $size: '$participants' }, 2] }
  }).select('participants');
  if (!conversations.length) return;
  const preferencesByUser = await getEffectivePreferencesForUsers([user._id]);
  for (const conversation of conversations) {
    const otherUserId = conversation.participants.find((participant) => String(participant) !== String(user._id));
    if (otherUserId) {
      const profile = serializeUserForViewer(
        user,
        otherUserId,
        preferencesByUser.get(String(user._id))
      );
      io.to(userRoom(String(otherUserId))).emit('user_presence_updated', {
        userId: String(user._id),
        isOnline: profile.isOnline,
        lastSeen: profile.lastSeen
      });
      if (refreshProfile) {
        io.to(userRoom(String(otherUserId))).emit('user_profile_updated', { userId: String(user._id) });
      }
    }
  }
}

export async function emitPrivacyUpdateForUser(userId) {
  await emitPresenceForUser(userId, true);
}

async function joinConversation(socket, user, conversationId) {
  const conversation = await assertConversationAccess(conversationId, user._id);
  const nextId = String(conversation._id);
  const previousId = socket.data.activeConversationId;
  if (previousId && previousId !== nextId) {
    socket.to(roomName(previousId)).emit('typing_stop', { userId: String(user._id) });
    await socket.leave(roomName(previousId));
  }
  socket.data.activeConversationId = nextId;
  socket.data.activeConversation = conversation;
  await socket.join(roomName(nextId));

  const otherUserId = conversation.participants.find((participant) => String(participant) !== String(user._id));
  if (isUserConnected(otherUserId)) {
    const presence = await visiblePresenceForViewer(otherUserId, user._id);
    if (presence) socket.emit('user_presence_updated', presence);
  }

  const pending = await Message.find({
    ...visibleMessagesFilter(conversation, user._id),
    senderId: { $ne: user._id },
    status: 'sent'
  }).select('_id senderId');
  if (pending.length && socket.connected) {
    const pendingIds = pending.map((message) => message._id);
    await Message.updateMany({ _id: { $in: pendingIds }, status: 'sent' }, { $set: { status: 'delivered' } });
    for (const message of pending) {
      emitToUser(message.senderId, 'message_delivered', { messageId: String(message._id), status: 'delivered' });
    }
  }
  return conversation;
}

export function initializeSockets(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: env.clientOrigins, credentials: true },
    transports: ['websocket', 'polling'],
    allowRequest(req, callback) {
      const origin = req.headers.origin;
      if (!isTrustedOrigin(origin)) {
        callback('Trusted Origin header required.', false);
        return;
      }
      callback(null, true);
    }
  });

  io.use(async (socket, next) => {
    try {
      const token = readCookie(socket.handshake.headers.cookie, 'twotalk_token');
      if (!token) return next(new Error('Authentication required.'));
      const payload = verifySocketJwt(token);

const session = await findActiveSession(payload.sid, payload.sub);

if (!session) {
  return next(new Error('Session is no longer valid.'));
}

const user = await User.findById(payload.sub);

if (!socketUserIsAllowed(user)) {
  return next(new Error('Unauthorized account.'));
}

socket.data.user = user;
socket.data.sessionId = payload.sid;
      const deviceId = deviceIdSchema.safeParse(socket.handshake.auth?.deviceId);
      socket.data.deviceId = deviceId.success ? deviceId.data : null;
      next();
    } catch (error) {
      next(new Error(error.name === 'TokenExpiredError' ? 'Session expired.' : 'Unauthorized connection.'));
    }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;
    const userId = String(user._id);
    let connectionRegistered = false;
    socket.data.activeConversationId = null;
    socket.data.activeConversation = null;

    socket.on('disconnect', async () => {
      if (!connectionRegistered) return;
      removeActiveDeviceSocket(userId, socket.data.deviceId, socket.id);
      try {
        const activeConnections = userConnections.get(userId) ?? 0;
        if (activeConnections <= 1) {
          userConnections.delete(userId);
          terminateCallForUser({ io, userId });
          const lastSeen = new Date();
          await User.updateOne({ _id: user._id }, { $set: { isOnline: false, lastSeen } });
          await emitPresenceForUser(user._id);
          await emitPresenceForGroups(user._id, false);
        } else {
          userConnections.set(userId, activeConnections - 1);
        }
        if (socket.data.activeConversationId) {
          socket.to(roomName(socket.data.activeConversationId)).emit('typing_stop', { userId });
        }
      } catch (error) {
        console.error('Unable to update presence after disconnect:', error);
      }
    });

    try {
      await socket.join(userRoom(userId));
      await socket.join(sessionRoom(socket.data.sessionId));

registerActiveDeviceSocket(userId, socket.data.deviceId, socket.id);
      const existingConnections = userConnections.get(userId) ?? 0;
      userConnections.set(userId, existingConnections + 1);
      connectionRegistered = true;

      socket.on('join_conversation', async (raw, callback) => {
        try {
          const { conversationId } = joinSchema.parse(raw);
          const conversation = await joinConversation(socket, user, conversationId);
          acknowledge(callback, { ok: true, conversationId: String(conversation._id) });
        } catch {
          acknowledge(callback, { error: 'Conversation access denied.' });
        }
      });

      socket.on('active_state', async (raw, callback) => {
        try {
          const state = activeStateSchema.parse(raw);
          if (state.conversationId) {
            await assertConversationAccess(state.conversationId, user._id);
          }
          updateActiveDeviceSocket(userId, socket.data.deviceId, socket.id, {
            conversationId: state.conversationId,
            visible: state.visible
          });
          acknowledge(callback, { ok: true });
        } catch {
          updateActiveDeviceSocket(userId, socket.data.deviceId, socket.id, {
            conversationId: null,
            visible: false
          });
          acknowledge(callback, { error: 'Invalid active state.' });
        }
      });

      socket.on('leave_conversation', (raw, callback) => {
        try {
          const { conversationId } = joinSchema.parse(raw);
          if (socket.data.activeConversationId !== conversationId) {
            acknowledge(callback, { ok: true });
            return;
          }
          socket.to(roomName(conversationId)).emit('typing_stop', { userId });
          void socket.leave(roomName(conversationId));
          socket.data.activeConversationId = null;
          socket.data.activeConversation = null;
          acknowledge(callback, { ok: true });
        } catch {
          acknowledge(callback, { error: 'Invalid conversation ID.' });
        }
      });

      socket.on('send_message', async (raw, callback) => {
        try {
          if (socket.data.lastMessageAt && Date.now() - socket.data.lastMessageAt < 350) {
            acknowledge(callback, { error: 'Please wait before sending another message.' });
            return;
          }
          const input = sendSchema.parse(raw);
          if (socket.data.activeConversationId !== input.conversationId) {
            acknowledge(callback, { error: 'Join this conversation before sending a message.' });
            return;
          }
          const conversation = await assertConversationAccess(input.conversationId, user._id);
          const replyTarget = await assertReplyTarget(conversation, user._id, input.replyTo);
          socket.data.lastMessageAt = Date.now();
          const recipientId = conversation.participants.find((id) => String(id) !== userId);
          const recipientConnected = isUserConnected(recipientId);
          const message = await createMessage({
            conversation,
            senderId: user._id,
            type: 'text',
            text: input.text,
            replyTo: replyTarget?._id ?? null,
            clientMessageId: input.clientMessageId,
            status: recipientConnected ? 'delivered' : 'sent'
          });
          const currentConversation = await Conversation.findById(conversation._id)
            .select('participants historyCutoffs bothHistoryCutoff');
          if (!isMessageVisibleToUser(message, currentConversation, userId)) {
            acknowledge(callback, { error: 'This message is no longer available.' });
            return;
          }
          const serialized = await serializeMessageWithReply(message, user._id, currentConversation);
          emitToUser(user._id, 'message_sent', serialized);
          if (isMessageVisibleToUser(message, currentConversation, recipientId)) {
            emitToUser(recipientId, 'receive_message', await serializeMessageWithReply(message, recipientId, currentConversation));
          }
          acknowledge(callback, { message: serialized });
          if (recipientConnected) {
            emitToUser(user._id, 'message_delivered', { messageId: String(message._id), status: 'delivered' });
          }
        } catch (error) {
          acknowledge(callback, { error: error.name === 'ZodError' ? 'Invalid message.' : 'Message could not be sent.' });
        }
      });

      socket.on('typing_start', () => {
        const conversationId = socket.data.activeConversationId;
        if (conversationId && socket.rooms.has(roomName(conversationId))) {
          socket.to(roomName(conversationId)).emit('typing_start', { userId });
        }
      });
      socket.on('typing_stop', () => {
        const conversationId = socket.data.activeConversationId;
        if (conversationId && socket.rooms.has(roomName(conversationId))) {
          socket.to(roomName(conversationId)).emit('typing_stop', { userId });
        }
      });

      registerCallHandlers({
        io,
        socket,
        user,
        isUserConnected,
        getActiveConversation: () => socket.data.activeConversation
      });
      registerSyncPlayHandlers({
        io,
        socket,
        user,
        getActiveConversation: () => socket.data.activeConversation
      });
      registerGroupHandlers({
        socket,
        user,
        emitToGroup: (groupId, event, payload) => io.to(groupRoomName(String(groupId))).emit(event, payload)
      });

      if (existingConnections === 0) {
        await User.updateOne({ _id: user._id }, { $set: { isOnline: true } });
        if (!socket.connected) return;
        await emitPresenceForUser(user._id);
        await emitPresenceForGroups(user._id, true);
      }
    } catch (error) {
      console.error('Socket connection setup failed:', error);
      socket.disconnect(true);
    }
  });

  return io;
}
