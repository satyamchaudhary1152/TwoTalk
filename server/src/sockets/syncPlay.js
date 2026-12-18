import { z } from 'zod';
import { SyncPlaySession } from '../models/SyncPlaySession.js';
import { assertConversationAccess } from '../services/conversation.js';
import {
  ACTIVE_SESSION_TTL_MS,
  applySyncPlayCommand,
  applySyncPlayQueueChange,
  isSessionParticipant,
  serializeSyncPlaySession,
  SyncPlayError
} from '../services/syncPlay.js';

const userRoom = (userId) => `user:${userId}`;
const objectIdPattern = /^[a-f\d]{24}$/i;
const uuidSchema = z.string().uuid();
const inviteSchema = z.object({
  conversationId: z.string().regex(objectIdPattern),
  requestId: uuidSchema
}).strict();
const sessionIdSchema = z.string().regex(objectIdPattern);
const lifecycleSchema = z.object({ sessionId: sessionIdSchema }).strict();
const resyncSchema = z.object({
  clientSentAt: z.number().int().nonnegative().optional()
}).strict();
const commandSchema = z.object({
  sessionId: sessionIdSchema,
  commandId: uuidSchema,
  expectedSequence: z.number().int().min(0),
  action: z.enum(['play', 'pause', 'seek', 'next', 'previous']),
  positionMs: z.number().int().min(0).max(86_400_000).optional()
}).strict().superRefine((command, context) => {
  if (command.action === 'seek' && command.positionMs === undefined) {
    context.addIssue({ code: 'custom', message: 'A seek position is required.', path: ['positionMs'] });
  }
  if (command.action !== 'seek' && command.positionMs !== undefined) {
    context.addIssue({ code: 'custom', message: 'Position is only valid for a seek.', path: ['positionMs'] });
  }
});
const queueItemSchema = z.object({
  itemId: uuidSchema,
  providerId: z.string().regex(/^[a-z0-9-]{1,40}$/),
  providerTrackId: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().min(1).max(200),
  album: z.string().trim().max(200).default(''),
  artworkUrl: z.string().max(2048).default('').refine((value) => (
    !value || URL.canParse(value) && new URL(value).protocol === 'https:'
  ), 'Artwork must use HTTPS.'),
  durationMs: z.number().int().min(1).max(86_400_000)
}).strict();
const queueChangeSchema = z.object({
  sessionId: sessionIdSchema,
  commandId: uuidSchema,
  expectedSequence: z.number().int().min(0),
  action: z.enum(['add', 'remove']),
  item: queueItemSchema.optional(),
  itemId: uuidSchema.optional()
}).strict().superRefine((change, context) => {
  if (change.action === 'add' && (!change.item || change.itemId)) {
    context.addIssue({ code: 'custom', message: 'An item is required to add to the queue.' });
  }
  if (change.action === 'remove' && (!change.itemId || change.item)) {
    context.addIssue({ code: 'custom', message: 'An item ID is required to remove from the queue.' });
  }
});

function acknowledge(callback, response) {
  if (typeof callback === 'function') callback(response);
}

function toPlainSession(session) {
  return typeof session.toObject === 'function' ? session.toObject() : session;
}

function emitToParticipants(io, session, event, payload) {
  io.to(userRoom(session.hostId)).emit(event, payload);
  io.to(userRoom(session.inviteeId)).emit(event, payload);
}

function reportFailure(callback, error) {
  if (error instanceof SyncPlayError) {
    acknowledge(callback, {
      ok: false,
      code: error.code,
      error: error.message,
      ...(error.session ? { session: error.session } : {})
    });
    return;
  }
  if (error?.name === 'ZodError') {
    acknowledge(callback, { ok: false, code: 'INVALID_REQUEST', error: 'Invalid SyncPlay request.' });
    return;
  }
  if (error?.code === 11000) {
    acknowledge(callback, {
      ok: false,
      code: 'SESSION_ALREADY_EXISTS',
      error: 'A participant already has an active SyncPlay session.'
    });
    return;
  }
  console.error('SyncPlay socket operation failed:', error);
  acknowledge(callback, { ok: false, code: 'SYNCPLAY_ERROR', error: 'The SyncPlay request could not be completed.' });
}

async function ensureUnexpired(session, now, { io, sessionModel, playbackAvailable }) {
  if (new Date(session.expiresAt).getTime() <= now) {
    const expired = await closeSession(sessionModel, session, 'expired', 'expired', now);
    const error = new SyncPlayError('SESSION_EXPIRED', 'This SyncPlay session has expired.', 410);
    error.session = await emitSession(io, expired, now, playbackAvailable);
    throw error;
  }
}

async function findAuthorizedSession(sessionId, userId, conversationAccess, sessionModel) {
  const session = await sessionModel.findById(sessionId);
  if (!session || !isSessionParticipant(session, userId)) {
    throw new SyncPlayError('SESSION_NOT_FOUND', 'SyncPlay session not found.', 404);
  }
  const conversation = await conversationAccess(session.conversationId, userId);
  const conversationParticipants = conversation.participants.map(String).sort();
  const sessionParticipants = [String(session.hostId), String(session.inviteeId)].sort();
  if (conversationParticipants.length !== 2
    || conversationParticipants.some((participantId, index) => participantId !== sessionParticipants[index])) {
    throw new SyncPlayError('SESSION_ACCESS_REVOKED', 'Conversation access is no longer available.', 403);
  }
  return session;
}

async function emitSession(io, session, now = Date.now(), playbackAvailable = () => false) {
  const isPlaybackAvailable = session.status === 'active'
    && await playbackAvailable(toPlainSession(session));
  const snapshot = serializeSyncPlaySession(session, now, isPlaybackAvailable);
  emitToParticipants(io, session, 'syncplay:state', snapshot);
  return snapshot;
}

async function closeSession(sessionModel, session, status, reason, now) {
  const updated = await sessionModel.findOneAndUpdate(
    { _id: session._id, sequence: session.sequence, currentForConversation: true },
    {
      $set: {
        status,
        currentForConversation: false,
        endedAt: new Date(now),
        endReason: reason,
        expiresAt: new Date(now + ACTIVE_SESSION_TTL_MS)
      },
      $inc: { sequence: 1 }
    },
    { new: true, runValidators: true }
  );
  if (!updated) throw new SyncPlayError('SESSION_CHANGED', 'The session changed. Refresh and try again.', 409);
  return updated;
}

async function mutateSession({ sessionModel, session, commandId, expectedSequence, now, mutate }) {
  const plain = toPlainSession(session);
  if (plain.recentCommandIds?.includes(commandId)) return session;
  if (plain.sequence !== expectedSequence) {
    const current = await sessionModel.findById(plain._id);
    const error = new SyncPlayError('STALE_STATE', 'The session changed on another device. State has been refreshed.', 409);
    if (current) error.session = serializeSyncPlaySession(current, now);
    throw error;
  }

  mutate(plain);
  const updated = await sessionModel.findOneAndUpdate(
    {
      _id: plain._id,
      sequence: expectedSequence,
      status: 'active',
      currentForConversation: true,
      expiresAt: { $gt: new Date(now) }
    },
    {
      $set: {
        queue: plain.queue,
        currentTrackIndex: plain.currentTrackIndex,
        playback: plain.playback,
        expiresAt: new Date(now + ACTIVE_SESSION_TTL_MS)
      },
      $inc: { sequence: 1 },
      $push: { recentCommandIds: { $each: [commandId], $slice: -64 } }
    },
    { new: true, runValidators: true }
  );
  if (!updated) {
    const current = await sessionModel.findById(plain._id);
    const error = new SyncPlayError('STALE_STATE', 'The session changed on another device. State has been refreshed.', 409);
    if (current) error.session = serializeSyncPlaySession(current, now);
    throw error;
  }
  return updated;
}

export function registerSyncPlayHandlers({
  io,
  socket,
  user,
  getActiveConversation,
  sessionModel = SyncPlaySession,
  conversationAccess = assertConversationAccess,
  playbackAvailable = () => false,
  now = () => Date.now()
}) {
  const userId = String(user._id);

  socket.on('syncplay:invite', async (raw, callback) => {
    try {
      const input = inviteSchema.parse(raw);
      const activeConversation = getActiveConversation();
      if (!activeConversation || String(activeConversation._id) !== input.conversationId) {
        throw new SyncPlayError('CONVERSATION_NOT_ACTIVE', 'Open this conversation before inviting someone.', 409);
      }
      const conversation = await conversationAccess(input.conversationId, userId);
      const inviteeId = conversation.participants.find((participantId) => String(participantId) !== userId);
      if (!inviteeId || conversation.participants.length !== 2) {
        throw new SyncPlayError('INVALID_CONVERSATION', 'SyncPlay is available only in one-to-one conversations.', 400);
      }

      const duplicate = await sessionModel.findOne({ requestId: input.requestId });
      if (duplicate) {
        if (String(duplicate.hostId) !== userId || String(duplicate.conversationId) !== input.conversationId) {
          throw new SyncPlayError('SESSION_NOT_FOUND', 'SyncPlay session not found.', 404);
        }
        acknowledge(callback, { ok: true, session: serializeSyncPlaySession(duplicate, now()) });
        return;
      }

      const current = await sessionModel.findOne({
        conversationId: input.conversationId,
        currentForConversation: true
      });
      const currentNow = now();
      if (current && new Date(current.expiresAt).getTime() <= currentNow) {
        await sessionModel.updateOne(
          { _id: current._id, currentForConversation: true },
          {
            $set: {
              status: 'expired',
              currentForConversation: false,
              endedAt: new Date(currentNow),
              endReason: 'expired'
            },
            $inc: { sequence: 1 }
          }
        );
      } else if (current) {
        throw new SyncPlayError('SESSION_ALREADY_EXISTS', 'A SyncPlay session already exists in this conversation.', 409);
      }

      const session = await sessionModel.create({
        requestId: input.requestId,
        conversationId: conversation._id,
        currentForConversation: true,
        hostId: userId,
        inviteeId: inviteeId,
        participantIds: [userId, inviteeId],
        status: 'invited',
        sequence: 0,
        queue: [],
        currentTrackIndex: -1,
        playback: { state: 'paused', positionMs: 0, anchorAt: null },
        expiresAt: new Date(currentNow + 2 * 60 * 1000)
      });
      const snapshot = await emitSession(io, session, currentNow, playbackAvailable);
      io.to(userRoom(inviteeId)).emit('syncplay:invitation', snapshot);
      acknowledge(callback, { ok: true, session: snapshot });
    } catch (error) {
      reportFailure(callback, error);
    }
  });

  socket.on('syncplay:accept', async (raw, callback) => {
    try {
      const { sessionId } = lifecycleSchema.parse(raw);
      let session = await findAuthorizedSession(sessionId, userId, conversationAccess, sessionModel);
      const currentNow = now();
      await ensureUnexpired(session, currentNow, { io, sessionModel, playbackAvailable });
      if (String(session.inviteeId) !== userId) {
        throw new SyncPlayError('INVITATION_FORBIDDEN', 'Only the invited participant can accept this invitation.', 403);
      }
      if (session.status === 'active') {
        acknowledge(callback, { ok: true, session: serializeSyncPlaySession(session, currentNow) });
        return;
      }
      if (session.status !== 'invited') {
        throw new SyncPlayError('INVITATION_CLOSED', 'This invitation is no longer available.', 409);
      }
      session = await sessionModel.findOneAndUpdate(
        {
          _id: session._id,
          status: 'invited',
          sequence: session.sequence,
          currentForConversation: true,
          expiresAt: { $gt: new Date(currentNow) }
        },
        {
          $set: {
            status: 'active',
            expiresAt: new Date(currentNow + ACTIVE_SESSION_TTL_MS),
            playback: { state: 'paused', positionMs: 0, anchorAt: null }
          },
          $inc: { sequence: 1 }
        },
        { new: true, runValidators: true }
      );
      if (!session) throw new SyncPlayError('SESSION_CHANGED', 'The invitation changed. Refresh and try again.', 409);
      const snapshot = await emitSession(io, session, currentNow, playbackAvailable);
      acknowledge(callback, { ok: true, session: snapshot });
    } catch (error) {
      reportFailure(callback, error);
    }
  });

  socket.on('syncplay:decline', async (raw, callback) => {
    try {
      const { sessionId } = lifecycleSchema.parse(raw);
      const session = await findAuthorizedSession(sessionId, userId, conversationAccess, sessionModel);
      const currentNow = now();
      await ensureUnexpired(session, currentNow, { io, sessionModel, playbackAvailable });
      if (session.status === 'declined' && String(session.inviteeId) === userId) {
        acknowledge(callback, { ok: true, session: serializeSyncPlaySession(session, currentNow) });
        return;
      }
      if (String(session.inviteeId) !== userId || session.status !== 'invited') {
        throw new SyncPlayError('INVITATION_FORBIDDEN', 'This invitation cannot be declined by this participant.', 403);
      }
      const closed = await closeSession(sessionModel, session, 'declined', 'declined', currentNow);
      const snapshot = await emitSession(io, closed, currentNow, playbackAvailable);
      acknowledge(callback, { ok: true, session: snapshot });
    } catch (error) {
      reportFailure(callback, error);
    }
  });

  socket.on('syncplay:cancel', async (raw, callback) => {
    try {
      const { sessionId } = lifecycleSchema.parse(raw);
      const session = await findAuthorizedSession(sessionId, userId, conversationAccess, sessionModel);
      const currentNow = now();
      await ensureUnexpired(session, currentNow, { io, sessionModel, playbackAvailable });
      if (session.status === 'cancelled' && String(session.hostId) === userId) {
        acknowledge(callback, { ok: true, session: serializeSyncPlaySession(session, currentNow) });
        return;
      }
      if (String(session.hostId) !== userId || session.status !== 'invited') {
        throw new SyncPlayError('INVITATION_FORBIDDEN', 'Only the inviter can cancel this pending invitation.', 403);
      }
      const closed = await closeSession(sessionModel, session, 'cancelled', 'cancelled', currentNow);
      const snapshot = await emitSession(io, closed, currentNow, playbackAvailable);
      acknowledge(callback, { ok: true, session: snapshot });
    } catch (error) {
      reportFailure(callback, error);
    }
  });

  socket.on('syncplay:command', async (raw, callback) => {
    try {
      const input = commandSchema.parse(raw);
      let session = await findAuthorizedSession(input.sessionId, userId, conversationAccess, sessionModel);
      const currentNow = now();
      await ensureUnexpired(session, currentNow, { io, sessionModel, playbackAvailable });
      if (session.status !== 'active') throw new SyncPlayError('SESSION_NOT_ACTIVE', 'This SyncPlay session is not active.', 409);
      if (!isSessionParticipant(session, userId)) throw new SyncPlayError('COMMAND_FORBIDDEN', 'You cannot control this session.', 403);
      const canPlayback = await playbackAvailable(toPlainSession(session));
      session = await mutateSession({
        sessionModel,
        session,
        commandId: input.commandId,
        expectedSequence: input.expectedSequence,
        now: currentNow,
        mutate: (draft) => applySyncPlayCommand(draft, input, currentNow, {
          playbackAvailable: canPlayback
        })
      });
      const snapshot = await emitSession(io, session, currentNow, playbackAvailable);
      acknowledge(callback, { ok: true, session: snapshot });
    } catch (error) {
      reportFailure(callback, error);
    }
  });

  socket.on('syncplay:queue', async (raw, callback) => {
    try {
      const input = queueChangeSchema.parse(raw);
      let session = await findAuthorizedSession(input.sessionId, userId, conversationAccess, sessionModel);
      const currentNow = now();
      await ensureUnexpired(session, currentNow, { io, sessionModel, playbackAvailable });
      if (session.status !== 'active' || !isSessionParticipant(session, userId)) {
        throw new SyncPlayError('QUEUE_FORBIDDEN', 'You cannot change this session queue.', 403);
      }
      session = await mutateSession({
        sessionModel,
        session,
        commandId: input.commandId,
        expectedSequence: input.expectedSequence,
        now: currentNow,
        mutate: (draft) => applySyncPlayQueueChange(draft, input)
      });
      const snapshot = await emitSession(io, session, currentNow, playbackAvailable);
      acknowledge(callback, { ok: true, session: snapshot });
    } catch (error) {
      reportFailure(callback, error);
    }
  });

  socket.on('syncplay:leave', async (raw, callback) => {
    try {
      const { sessionId } = lifecycleSchema.parse(raw);
      const session = await findAuthorizedSession(sessionId, userId, conversationAccess, sessionModel);
      const currentNow = now();
      await ensureUnexpired(session, currentNow, { io, sessionModel, playbackAvailable });
      if (session.status === 'ended' && session.endReason === 'participant-left') {
        acknowledge(callback, { ok: true, session: serializeSyncPlaySession(session, currentNow) });
        return;
      }
      if (session.status !== 'active') {
        throw new SyncPlayError('SESSION_NOT_ACTIVE', 'This SyncPlay session is not active.', 409);
      }
      const closed = await closeSession(sessionModel, session, 'ended', 'participant-left', currentNow);
      const snapshot = await emitSession(io, closed, currentNow, playbackAvailable);
      acknowledge(callback, { ok: true, session: snapshot });
    } catch (error) {
      reportFailure(callback, error);
    }
  });

  socket.on('syncplay:end', async (raw, callback) => {
    try {
      const { sessionId } = lifecycleSchema.parse(raw);
      const session = await findAuthorizedSession(sessionId, userId, conversationAccess, sessionModel);
      const currentNow = now();
      await ensureUnexpired(session, currentNow, { io, sessionModel, playbackAvailable });
      if (session.status === 'ended' && session.endReason === 'host-ended' && String(session.hostId) === userId) {
        acknowledge(callback, { ok: true, session: serializeSyncPlaySession(session, currentNow) });
        return;
      }
      if (String(session.hostId) !== userId || session.status !== 'active') {
        throw new SyncPlayError('SESSION_END_FORBIDDEN', 'Only the session host can end this session.', 403);
      }
      const closed = await closeSession(sessionModel, session, 'ended', 'host-ended', currentNow);
      const snapshot = await emitSession(io, closed, currentNow, playbackAvailable);
      acknowledge(callback, { ok: true, session: snapshot });
    } catch (error) {
      reportFailure(callback, error);
    }
  });

  socket.on('syncplay:resync', async (raw, callback) => {
    try {
      resyncSchema.parse(raw);
      const currentNow = now();
      const sessions = await sessionModel.find({
        $or: [{ hostId: userId }, { inviteeId: userId }],
        status: { $in: ['invited', 'active'] },
        expiresAt: { $gt: new Date(currentNow) }
      }).sort({ updatedAt: -1 }).limit(20);
      await Promise.all(sessions.map((session) => conversationAccess(session.conversationId, userId)));
      const snapshots = await Promise.all(sessions.map(async (session) => {
        const isPlaybackAvailable = session.status === 'active'
          && await playbackAvailable(toPlainSession(session));
        return serializeSyncPlaySession(session, currentNow, isPlaybackAvailable);
      }));
      acknowledge(callback, {
        ok: true,
        sessions: snapshots,
        serverTime: new Date(currentNow).toISOString()
      });
    } catch (error) {
      reportFailure(callback, error);
    }
  });
}
