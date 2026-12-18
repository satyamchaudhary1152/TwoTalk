export const INVITATION_TTL_MS = 2 * 60 * 1000;
export const ACTIVE_SESSION_TTL_MS = 4 * 60 * 60 * 1000;
export const PLAYBACK_START_DELAY_MS = 1500;
export const MAX_QUEUE_ITEMS = 50;

export class SyncPlayError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'SyncPlayError';
    this.code = code;
    this.status = status;
  }
}

export function isSessionParticipant(session, userId) {
  return [session.hostId, session.inviteeId].some((id) => String(id) === String(userId));
}

export function getPlaybackPosition(session, now = Date.now()) {
  const position = session.playback?.positionMs ?? 0;
  if (session.playback?.state !== 'playing' || !session.playback.anchorAt) return position;
  const elapsed = Math.max(0, now - new Date(session.playback.anchorAt).getTime());
  const duration = session.queue?.[session.currentTrackIndex]?.durationMs;
  return Math.min(duration ?? Number.MAX_SAFE_INTEGER, position + elapsed);
}

export function serializeSyncPlaySession(session, now = Date.now(), providerPlaybackAvailable = false) {
  const playbackPositionMs = getPlaybackPosition(session, now);
  return {
    sessionId: String(session._id),
    requestId: session.requestId,
    conversationId: String(session.conversationId),
    hostId: String(session.hostId),
    inviteeId: String(session.inviteeId),
    status: session.status,
    sequence: session.sequence,
    queue: (session.queue ?? []).map((item) => ({
      itemId: item.itemId,
      providerId: item.providerId,
      providerTrackId: item.providerTrackId,
      title: item.title,
      artist: item.artist,
      album: item.album,
      artworkUrl: item.artworkUrl,
      durationMs: item.durationMs
    })),
    currentTrackIndex: session.currentTrackIndex,
    playback: {
      state: session.playback?.state ?? 'paused',
      positionMs: playbackPositionMs,
      anchorAt: session.playback?.anchorAt?.toISOString?.() ?? null
    },
    providerPlaybackAvailable: Boolean(providerPlaybackAvailable),
    serverTime: new Date(now).toISOString(),
    expiresAt: new Date(session.expiresAt).toISOString(),
    endedAt: session.endedAt ? new Date(session.endedAt).toISOString() : null,
    endReason: session.endReason ?? ''
  };
}

function assertActiveSession(session) {
  if (session.status !== 'active') {
    throw new SyncPlayError('SESSION_NOT_ACTIVE', 'This SyncPlay session is not active.', 409);
  }
}

function setPausedPlayback(session, now) {
  session.playback = {
    state: 'paused',
    positionMs: getPlaybackPosition(session, now),
    anchorAt: null
  };
}

export function applySyncPlayCommand(session, command, now = Date.now(), { playbackAvailable = false } = {}) {
  assertActiveSession(session);
  switch (command.action) {
    case 'play': {
      if (!playbackAvailable) {
        throw new SyncPlayError('PROVIDER_UNAVAILABLE', 'Playback is unavailable until a licensed provider is integrated.');
      }
      if (!session.queue?.[session.currentTrackIndex]) {
        throw new SyncPlayError('NO_TRACK_SELECTED', 'Add a track before starting playback.');
      }
      session.playback = {
        state: 'playing',
        positionMs: getPlaybackPosition(session, now),
        anchorAt: new Date(now + PLAYBACK_START_DELAY_MS)
      };
      return;
    }
    case 'pause':
      setPausedPlayback(session, now);
      return;
    case 'seek': {
      if (!playbackAvailable) {
        throw new SyncPlayError('PROVIDER_UNAVAILABLE', 'Seeking is unavailable until a licensed provider is integrated.');
      }
      const currentTrack = session.queue?.[session.currentTrackIndex];
      if (!currentTrack) throw new SyncPlayError('NO_TRACK_SELECTED', 'There is no track to seek.');
      const resumeAfterSeek = session.playback.state === 'playing';
      session.playback = {
        state: resumeAfterSeek ? 'playing' : 'paused',
        positionMs: Math.min(command.positionMs, currentTrack.durationMs),
        anchorAt: resumeAfterSeek ? new Date(now) : null
      };
      return;
    }
    case 'next':
    case 'previous': {
      const queueLength = session.queue?.length ?? 0;
      if (!queueLength) throw new SyncPlayError('QUEUE_EMPTY', 'Add a track before changing tracks.');
      const resumeAfterTrackChange = session.playback.state === 'playing' && playbackAvailable;
      const currentIndex = session.currentTrackIndex < 0 ? 0 : session.currentTrackIndex;
      const offset = command.action === 'next' ? 1 : -1;
      session.currentTrackIndex = (currentIndex + offset + queueLength) % queueLength;
      session.playback = {
        state: resumeAfterTrackChange ? 'playing' : 'paused',
        positionMs: 0,
        anchorAt: resumeAfterTrackChange ? new Date(now + PLAYBACK_START_DELAY_MS) : null
      };
      return;
    }
    default:
      throw new SyncPlayError('INVALID_COMMAND', 'Unsupported playback command.');
  }
}

export function applySyncPlayQueueChange(session, change) {
  assertActiveSession(session);
  const queue = [...(session.queue ?? [])];
  if (change.action === 'add') {
    if (queue.some((item) => item.itemId === change.item.itemId)) return;
    if (queue.length >= MAX_QUEUE_ITEMS) {
      throw new SyncPlayError('QUEUE_FULL', 'The shared queue is full.', 409);
    }
    queue.push(change.item);
    session.queue = queue;
    if (session.currentTrackIndex < 0) session.currentTrackIndex = 0;
    return;
  }

  const index = queue.findIndex((item) => item.itemId === change.itemId);
  if (index < 0) throw new SyncPlayError('QUEUE_ITEM_NOT_FOUND', 'That item is no longer in the queue.', 404);
  queue.splice(index, 1);
  if (session.currentTrackIndex === index) {
    session.currentTrackIndex = queue.length ? Math.min(index, queue.length - 1) : -1;
    session.playback = { state: 'paused', positionMs: 0, anchorAt: null };
  } else if (session.currentTrackIndex > index) {
    session.currentTrackIndex -= 1;
  }
  session.queue = queue;
}
