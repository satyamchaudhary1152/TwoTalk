import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { createCallMessage, serializeMessageWithReply } from '../services/messages.js';
import { isMessageVisibleToUser } from '../services/messageVisibility.js';
import { getEffectivePreferences, serializeUserForViewer } from '../services/privacy.js';
import { isBlockedBetween } from '../services/blocking.js';

const activeCalls = new Map();
const userRoom = (userId) => `user:${userId}`;
const acknowledge = (callback, response) => {
  if (typeof callback === 'function') callback(response);
};
const callIdSchema = z.object({ callId: z.string().uuid() }).strict();
const initiateSchema = z.object({
  requestId: z.string().uuid(),
  type: z.enum(['audio', 'video'])
}).strict();
const descriptionSchema = z.object({
  callId: z.string().uuid(),
  description: z.object({
    type: z.enum(['offer', 'answer']),
    sdp: z.string().min(1).max(128_000)
  }).strict()
}).strict();
const candidateSchema = z.object({
  callId: z.string().uuid(),
  candidate: z.object({
    candidate: z.string().min(1).max(4096),
    sdpMid: z.string().max(256).nullable().optional(),
    sdpMLineIndex: z.number().int().min(0).nullable().optional(),
    usernameFragment: z.string().max(256).nullable().optional()
  }).strict()
}).strict();
const endSchema = z.object({
  callId: z.string().uuid(),
  reason: z.enum(['user-ended', 'cancelled', 'connection-lost', 'page-closed']).optional()
}).strict();
const timeoutMs = 45_000;

function otherParticipant(conversation, userId) {
  return String(conversation.participants.find((participant) => String(participant) !== userId));
}

function callFor(callId, userId) {
  const call = [...activeCalls.values()].find((candidate) => candidate.callId === callId);
  if (!call || !isCallParticipant(call, userId)) return null;
  return call;
}

export function isCallParticipant(call, userId) {
  return Boolean(call)
    && (String(call.callerId) === String(userId) || String(call.calleeId) === String(userId));
}

function userHasActiveCall(userId) {
  return [...activeCalls.values()].some((call) => (
    String(call.callerId) === userId || String(call.calleeId) === userId
  ));
}

async function writeCallLog(io, call, status) {
  try {
    const message = await createCallMessage({ conversation: call.conversation, call, status });
    const [currentMessage, currentConversation] = await Promise.all([
      Message.findById(message._id),
      Conversation.findById(call.conversation._id).select('historyCutoffs bothHistoryCutoff')
    ]);
    for (const participantId of call.conversation.participants) {
      if (isMessageVisibleToUser(currentMessage, currentConversation, participantId)) {
        const payload = await serializeMessageWithReply(currentMessage ?? message, participantId, currentConversation);
        io.to(userRoom(String(participantId))).emit('call:log', payload);
      }
    }
  } catch (error) {
    console.error('Unable to persist call history:', error);
  }
}

function finishCall(io, call, status, reason) {
  const conversationId = String(call.conversation._id);
  if (activeCalls.get(conversationId) !== call) return false;
  activeCalls.delete(conversationId);
  clearTimeout(call.ringTimer);
  clearTimeout(call.connectionTimer);

  const payload = { callId: call.callId, status, reason };
  io.to(userRoom(String(call.callerId))).emit('call:end', payload);
  io.to(userRoom(String(call.calleeId))).emit('call:end', payload);
  if (reason === 'timeout') {
    io.to(userRoom(String(call.callerId))).emit('call:timeout', payload);
    io.to(userRoom(String(call.calleeId))).emit('call:timeout', payload);
  }
  void writeCallLog(io, call, status);
  return true;
}

function persistImmediateCallLog(io, call, status) {
  void writeCallLog(io, call, status);
}

export function registerCallHandlers({ io, socket, user, isUserConnected, getActiveConversation }) {
  const userId = String(user._id);

  socket.on('call:initiate', async (raw, callback) => {
    let input;
    try {
      input = initiateSchema.parse(raw);
    } catch {
      acknowledge(callback, { ok: false, error: 'Invalid call request.' });
      return;
    }
    const conversation = getActiveConversation();
    if (!conversation || !conversation.participants.some((id) => String(id) === userId)) {
      acknowledge(callback, { ok: false, error: 'Join a private conversation before calling.' });
      return;
    }
    const conversationId = String(conversation._id);
    const calleeId = otherParticipant(conversation, userId);
    try {
      if (await isBlockedBetween(userId, calleeId)) {
        acknowledge(callback, {
          ok: false,
          error: 'The call could not be started.'
        });
        return;
      }
    } catch {
      acknowledge(callback, {
        ok: false,
        error: 'The call could not be started.'
      });
      return;
    }
    const existing = activeCalls.get(conversationId);
    const busy = userHasActiveCall(userId) || userHasActiveCall(calleeId);
    if (busy || !isUserConnected(calleeId)) {
      const reason = busy ? 'busy' : 'offline';
      socket.emit('call:busy', { requestId: input.requestId, reason });
      acknowledge(callback, { ok: false, reason });
      const failedAttempt = {
        conversation,
        callId: randomUUID(),
        callerId: userId,
        calleeId,
        type: input.type,
        connectedAt: null
      };
      persistImmediateCallLog(io, failedAttempt, busy ? 'busy' : 'unavailable');
      return;
    }

    let callerProfile;
    try {
      callerProfile = serializeUserForViewer(user, calleeId, await getEffectivePreferences(userId));
    } catch {
      acknowledge(callback, { ok: false, error: 'The call could not be started.' });
      return;
    }

    const call = {
      conversation,
      callId: randomUUID(),
      callerId: userId,
      calleeId,
      type: input.type,
      phase: 'ringing',
      connectedAt: null,
      ringTimer: null,
      connectionTimer: null
    };
    activeCalls.set(conversationId, call);
    call.ringTimer = setTimeout(() => finishCall(io, call, 'missed', 'timeout'), timeoutMs);
    call.ringTimer.unref?.();

    acknowledge(callback, { ok: true, callId: call.callId, status: 'ringing' });
    io.to(userRoom(calleeId)).emit('call:incoming', {
      callId: call.callId,
      type: call.type,
      createdAt: new Date().toISOString(),
      caller: {
        _id: userId,
        displayName: user.displayName,
        profilePicture: callerProfile.profilePicture
      }
    });
  });

  socket.on('call:accept', async (raw, callback) => {
    let input;
    try {
      input = callIdSchema.parse(raw);
    } catch {
      acknowledge(callback, { ok: false, error: 'Invalid call response.' });
      return;
    }
    let call = callFor(input.callId, userId);
    if (!call || String(call.calleeId) !== userId || call.phase !== 'ringing') {
      acknowledge(callback, { ok: false, error: 'This call can no longer be accepted.' });
      return;
    }
    let calleeProfile;
    try {
      calleeProfile = serializeUserForViewer(
        user,
        call.callerId,
        await getEffectivePreferences(userId)
      );
    } catch {
      acknowledge(callback, { ok: false, error: 'The call profile could not be loaded.' });
      return;
    }
    call = callFor(input.callId, userId);
    if (!call || String(call.calleeId) !== userId || call.phase !== 'ringing') {
      acknowledge(callback, { ok: false, error: 'This call can no longer be accepted.' });
      return;
    }
    clearTimeout(call.ringTimer);
    call.phase = 'connecting';
    call.connectionTimer = setTimeout(() => finishCall(io, call, 'failed', 'connection-timeout'), timeoutMs);
    call.connectionTimer.unref?.();
    acknowledge(callback, { ok: true });
    io.to(userRoom(String(call.callerId))).emit('call:accept', {
      callId: input.callId,
      callee: {
        _id: userId,
        displayName: user.displayName,
        profilePicture: calleeProfile.profilePicture
      }
    });
  });

  socket.on('call:decline', (raw, callback) => {
    try {
      const { callId } = callIdSchema.parse(raw);
      const call = callFor(callId, userId);
      if (!call || String(call.calleeId) !== userId || call.phase !== 'ringing') {
        acknowledge(callback, { ok: false, error: 'This call can no longer be declined.' });
        return;
      }
      acknowledge(callback, { ok: true });
      finishCall(io, call, 'declined', 'declined');
    } catch {
      acknowledge(callback, { ok: false, error: 'Invalid call response.' });
    }
  });

  socket.on('call:offer', (raw, callback) => relaySignal({
    io, socket, raw, callback, schema: descriptionSchema, userId, event: 'call:offer', allowedPhases: ['connecting']
  }));
  socket.on('call:answer', (raw, callback) => relaySignal({
    io, socket, raw, callback, schema: descriptionSchema, userId, event: 'call:answer', allowedPhases: ['connecting']
  }));
  socket.on('call:ice-candidate', (raw, callback) => relaySignal({
    io, socket, raw, callback, schema: candidateSchema, userId, event: 'call:ice-candidate', allowedPhases: ['connecting']
  }));

  socket.on('call:connected', (raw, callback) => {
    try {
      const { callId } = callIdSchema.parse(raw);
      const call = callFor(callId, userId);
      if (!call || !['connecting', 'connected'].includes(call.phase)) {
        acknowledge(callback, { ok: false, error: 'Call is not connecting.' });
        return;
      }
      if (call.phase !== 'connected') {
        call.phase = 'connected';
        call.connectedAt = Date.now();
        clearTimeout(call.connectionTimer);
        io.to(userRoom(String(call.callerId))).emit('call:connected', { callId, connectedAt: call.connectedAt });
        io.to(userRoom(String(call.calleeId))).emit('call:connected', { callId, connectedAt: call.connectedAt });
      }
      acknowledge(callback, { ok: true });
    } catch {
      acknowledge(callback, { ok: false, error: 'Invalid call state.' });
    }
  });

  socket.on('call:end', (raw, callback) => {
    try {
      const input = endSchema.parse(raw);
      const call = callFor(input.callId, userId);
      if (!call) {
        acknowledge(callback, { ok: false, error: 'Call is no longer active.' });
        return;
      }
      acknowledge(callback, { ok: true });
      const status = call.phase === 'connected' ? 'ended' : 'cancelled';
      finishCall(io, call, status, input.reason ?? 'user-ended');
    } catch {
      acknowledge(callback, { ok: false, error: 'Invalid call request.' });
    }
  });
}

function relaySignal({ io, socket, raw, callback, schema, userId, event, allowedPhases }) {
  try {
    const input = schema.parse(raw);
    const call = callFor(input.callId, userId);
    if (!call || !allowedPhases.includes(call.phase)) {
      acknowledge(callback, { ok: false, error: 'Call signaling is not allowed in this state.' });
      return;
    }
    const recipientId = String(call.callerId) === userId ? String(call.calleeId) : String(call.callerId);
    io.to(userRoom(recipientId)).emit(event, input);
    acknowledge(callback, { ok: true });
  } catch {
    acknowledge(callback, { ok: false, error: 'Invalid call signaling data.' });
  }
}

export function terminateCallForUser({ io, userId }) {
  for (const call of activeCalls.values()) {
    if (String(call.callerId) !== userId && String(call.calleeId) !== userId) continue;
    const status = call.phase === 'connected' ? 'failed' : String(call.calleeId) === userId ? 'missed' : 'cancelled';
    finishCall(io, call, status, 'peer-disconnected');
  }
}
