import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { Message } from '../models/Message.js';
import { getPrivateConversation } from '../services/conversation.js';
import { createMessage, serializeMessage } from '../services/messages.js';
import { socketUserIsAllowed } from '../middleware/auth.js';
import { registerCallHandlers, terminateCallForUser } from './calls.js';

let io;
const userConnections = new Map();
const roomName = (conversationId) => `conversation:${conversationId}`;
const userRoom = (userId) => `user:${userId}`;
const acknowledge = (callback, response) => {
  if (typeof callback === 'function') callback(response);
};

function readCookie(header, name) {
  const match = header?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

export function emitToConversation(conversation, event, payload, exceptUserId = null) {
  if (!io) return;
  const room = io.to(roomName(String(conversation._id)));
  if (exceptUserId) room.except(userRoom(exceptUserId)).emit(event, payload);
  else room.emit(event, payload);
}

export function isUserConnected(userId) {
  return userConnections.has(String(userId));
}

export function initializeSockets(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: env.clientOrigins, credentials: true },
    transports: ['websocket', 'polling']
  });

  io.use(async (socket, next) => {
    try {
      const token = readCookie(socket.handshake.headers.cookie, 'twotalk_token');
      if (!token) return next(new Error('Authentication required.'));
      const payload = jwt.verify(token, env.JWT_SECRET);
      const user = await User.findById(payload.sub);
      if (!socketUserIsAllowed(user)) return next(new Error('Unauthorized account.'));
      const conversation = await getPrivateConversation();
      if (!conversation.participants.some((id) => String(id) === String(user._id))) {
        return next(new Error('Conversation access denied.'));
      }
      socket.data.user = user;
      socket.data.privateConversation = conversation;
      next();
    } catch (error) {
      next(new Error(error.name === 'TokenExpiredError' ? 'Session expired.' : 'Unauthorized connection.'));
    }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;
    const conversation = socket.data.privateConversation;
    const userId = String(user._id);
    let connectionRegistered = false;
    socket.data.conversationId = null;
    socket.on('disconnect', async () => {
      if (!connectionRegistered) return;
      try {
        const activeConnections = userConnections.get(userId) ?? 0;
        if (activeConnections <= 1) {
          userConnections.delete(userId);
          terminateCallForUser({ io, conversation, userId });
          await User.updateOne({ _id: user._id }, { $set: { isOnline: false, lastSeen: new Date() } });
          if (socket.data.conversationId) {
            io.to(roomName(socket.data.conversationId)).emit('user_offline', {
              userId,
              lastSeen: new Date().toISOString()
            });
            io.to(roomName(socket.data.conversationId)).emit('typing_stop', { userId });
          }
        } else {
          userConnections.set(userId, activeConnections - 1);
        }
      } catch (error) {
        console.error('Unable to update presence after disconnect:', error);
      }
    });

    try {
      socket.join(roomName(String(conversation._id)));
      socket.join(userRoom(userId));
      socket.data.conversationId = String(conversation._id);
      const existingConnections = userConnections.get(userId) ?? 0;
      userConnections.set(userId, existingConnections + 1);
      connectionRegistered = true;
      const otherUserId = conversation.participants.find((id) => String(id) !== userId);

      socket.on('join_conversation', (requestedId, callback) => {
        if (String(requestedId) !== String(conversation._id)) {
          acknowledge(callback, { error: 'Conversation access denied.' });
          return;
        }
        acknowledge(callback, { ok: true });
      });

      const sendSchema = z.object({
        type: z.literal('text').default('text'),
        text: z.string().trim().min(1).max(5000),
        clientMessageId: z.string().min(1).max(100)
      }).strict();
      socket.on('send_message', async (raw, callback) => {
        try {
          if (socket.data.lastMessageAt && Date.now() - socket.data.lastMessageAt < 350) {
            acknowledge(callback, { error: 'Please wait before sending another message.' });
            return;
          }
          const input = sendSchema.parse(raw);
          socket.data.lastMessageAt = Date.now();
          const recipientConnected = userConnections.has(String(otherUserId));
          const message = await createMessage({
            conversation,
            senderId: user._id,
            type: 'text',
            text: input.text,
            clientMessageId: input.clientMessageId,
            status: recipientConnected ? 'delivered' : 'sent'
          });
          const serialized = serializeMessage(message);
          socket.emit('message_sent', serialized);
          socket.to(roomName(String(conversation._id))).emit('receive_message', serialized);
          acknowledge(callback, { message: serialized });
          if (recipientConnected) socket.emit('message_delivered', { messageId: String(message._id), status: 'delivered' });
        } catch (error) {
          acknowledge(callback, { error: error.name === 'ZodError' ? 'Invalid message.' : 'Message could not be sent.' });
        }
      });

      socket.on('typing_start', () => socket.to(roomName(String(conversation._id))).emit('typing_start', { userId }));
      socket.on('typing_stop', () => socket.to(roomName(String(conversation._id))).emit('typing_stop', { userId }));
      registerCallHandlers({ io, socket, conversation, user, isUserConnected });

      if (existingConnections === 0) {
        await User.updateOne({ _id: user._id }, { $set: { isOnline: true } });
        if (!socket.connected) return;
        socket.to(roomName(String(conversation._id))).emit('user_online', { userId });
      }
      if (userConnections.has(String(otherUserId))) socket.emit('user_online', { userId: String(otherUserId) });

      const pending = await Message.find({
        conversationId: conversation._id,
        senderId: { $ne: user._id },
        status: 'sent'
      }).select('_id senderId');
      if (!socket.connected) return;
      if (pending.length) {
        await Message.updateMany({ _id: { $in: pending.map((message) => message._id) } }, { $set: { status: 'delivered' } });
        for (const message of pending) {
          io.to(userRoom(String(message.senderId))).emit('message_delivered', { messageId: String(message._id), status: 'delivered' });
        }
      }
    } catch (error) {
      console.error('Socket connection setup failed:', error);
      socket.disconnect(true);
    }
  });

  return io;
}
