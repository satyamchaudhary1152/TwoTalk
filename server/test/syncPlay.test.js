import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/twotalk_syncplay_tests',
  JWT_SECRET: 'syncplay-test-jwt-secret-at-least-32-characters',
  CLIENT_URL: 'http://localhost:5173'
});

const [{ registerSyncPlayHandlers }, syncPlay, { SyncPlaySession }] = await Promise.all([
  import('../src/sockets/syncPlay.js'),
  import('../src/services/syncPlay.js'),
  import('../src/models/SyncPlaySession.js')
]);

const hostId = new mongoose.Types.ObjectId().toString();
const inviteeId = new mongoose.Types.ObjectId().toString();
const outsiderId = new mongoose.Types.ObjectId().toString();
const conversationId = new mongoose.Types.ObjectId().toString();
const track = {
  itemId: '4c3a5952-b4d0-41e7-a87d-f442a0401951',
  providerId: 'licensed-provider',
  providerTrackId: 'track-42',
  title: 'Test track',
  artist: 'Test artist',
  album: 'Test album',
  artworkUrl: '',
  durationMs: 180_000
};

function clone(value) {
  return structuredClone(value);
}

function createMemorySessionModel() {
  const documents = new Map();
  const sameId = (left, right) => String(left) === String(right);
  const matches = (document, query) => Object.entries(query).every(([key, value]) => {
    if (key === '$or') return value.some((part) => matches(document, part));
    if (value && typeof value === 'object' && '$gt' in value) {
      return new Date(document[key]).getTime() > new Date(value.$gt).getTime();
    }
    if (value && typeof value === 'object' && '$in' in value) return value.$in.includes(document[key]);
    return key === '_id' || key === 'hostId' || key === 'inviteeId' || key === 'conversationId'
      ? sameId(document[key], value)
      : document[key] === value;
  });
  const asDocument = (value) => value && ({
    ...value,
    toObject: () => clone(value)
  });

  return {
    documents,
    async findOne(query) {
      return asDocument([...documents.values()].find((document) => matches(document, query)) ?? null);
    },
    async findById(id) {
      return asDocument(documents.get(String(id)) ?? null);
    },
    async create(input) {
      const sessionId = new mongoose.Types.ObjectId().toString();
      const document = {
        _id: sessionId,
        recentCommandIds: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        ...clone(input)
      };
      if ([...documents.values()].some((item) => item.currentForConversation
        && (item.conversationId === document.conversationId
          || item.participantIds.some((participantId) => document.participantIds.includes(participantId))))) {
        throw Object.assign(new Error('Duplicate session.'), { code: 11000 });
      }
      documents.set(sessionId, document);
      return asDocument(document);
    },
    async updateOne(filter, update) {
      const document = [...documents.values()].find((item) => matches(item, filter));
      if (!document) return { modifiedCount: 0 };
      Object.assign(document, clone(update.$set ?? {}));
      if (update.$inc) {
        for (const [key, increment] of Object.entries(update.$inc)) document[key] += increment;
      }
      return { modifiedCount: 1 };
    },
    async findOneAndUpdate(filter, update) {
      const document = [...documents.values()].find((item) => matches(item, filter));
      if (!document) return null;
      Object.assign(document, clone(update.$set ?? {}));
      if (update.$unset) {
        for (const key of Object.keys(update.$unset)) delete document[key];
      }
      if (update.$inc) {
        for (const [key, increment] of Object.entries(update.$inc)) document[key] += increment;
      }
      if (update.$push) {
        for (const [key, value] of Object.entries(update.$push)) {
          const current = document[key] ?? [];
          const additions = value.$each ?? [value];
          current.push(...clone(additions));
          if (Number.isInteger(value.$slice) && value.$slice < 0) current.splice(0, current.length + value.$slice);
          document[key] = current;
        }
      }
      document.updatedAt = new Date();
      return asDocument(document);
    },
    find(query) {
      let result = [...documents.values()].filter((document) => matches(document, query));
      return {
        sort() { result = result.sort((left, right) => right.updatedAt - left.updatedAt); return this; },
        limit(count) { result = result.slice(0, count); return this; },
        then(resolve, reject) { return Promise.resolve(result.map(asDocument)).then(resolve, reject); }
      };
    }
  };
}

function createSocket(userId, activeConversation) {
  const handlers = new Map();
  return {
    handlers,
    on(event, handler) { handlers.set(event, handler); },
    data: {},
    userId,
    activeConversation
  };
}

function createHarness({ playbackAvailable = () => false, currentTime = Date.now() } = {}) {
  let clockMs = currentTime;
  const sessionModel = createMemorySessionModel();
  const events = [];
  const io = {
    to(room) {
      return { emit: (event, payload) => events.push({ room, event, payload }) };
    }
  };
  const conversation = { _id: conversationId, participants: [hostId, inviteeId] };
  const conversationAccess = async (id, userId) => {
    if (String(id) !== conversationId || !conversation.participants.includes(String(userId))) {
      throw Object.assign(new Error('Conversation not found.'), { status: 404 });
    }
    return conversation;
  };
  const registerSocket = (userId) => {
    const socket = createSocket(userId, conversation);
    registerSyncPlayHandlers({
      io,
      socket,
      user: { _id: socket.userId },
      getActiveConversation: () => socket.activeConversation,
      sessionModel,
      conversationAccess,
      playbackAvailable,
      now: () => clockMs
    });
    return socket;
  };
  const hostSocket = registerSocket(hostId);
  const inviteeSocket = registerSocket(inviteeId);
  const outsiderSocket = registerSocket(outsiderId);
  return {
    sessionModel,
    events,
    hostSocket,
    inviteeSocket,
    outsiderSocket,
    registerSocket,
    advanceTime(milliseconds) { clockMs += milliseconds; }
  };
}

function emit(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const handler = socket.handlers.get(event);
    assert.ok(handler, `Expected handler for ${event}`);
    const operation = handler(payload, resolve);
    operation?.catch(reject);
  });
}

test('only the invited conversation participant can accept and the inviter may cancel', async () => {
  const harness = createHarness();
  const invitation = await emit(harness.hostSocket, 'syncplay:invite', {
    conversationId,
    requestId: 'ca32f5bf-ef5e-4411-8024-b0527d880920'
  });
  assert.equal(invitation.ok, true);
  assert.equal(invitation.session.status, 'invited');
  assert.equal(invitation.session.providerPlaybackAvailable, false);
  assert.ok(harness.events.some((event) => (
    event.room === `user:${inviteeId}` && event.event === 'syncplay:invitation'
  )));

  const unauthorized = await emit(harness.outsiderSocket, 'syncplay:accept', {
    sessionId: invitation.session.sessionId
  });
  assert.equal(unauthorized.code, 'SESSION_NOT_FOUND');

  const accepted = await emit(harness.inviteeSocket, 'syncplay:accept', {
    sessionId: invitation.session.sessionId
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.session.status, 'active');
  assert.equal(accepted.session.sequence, 1);
  assert.equal(accepted.session.playback.state, 'paused');
  assert.equal(accepted.session.providerPlaybackAvailable, false);

  const notHost = await emit(harness.inviteeSocket, 'syncplay:end', {
    sessionId: invitation.session.sessionId
  });
  assert.equal(notHost.code, 'SESSION_END_FORBIDDEN');

  const ended = await emit(harness.hostSocket, 'syncplay:end', {
    sessionId: invitation.session.sessionId
  });
  assert.equal(ended.session.status, 'ended');
  assert.equal(ended.session.endReason, 'host-ended');
});

test('declined and cancelled invitations release the conversation session slot', async () => {
  const declinedHarness = createHarness();
  const first = await emit(declinedHarness.hostSocket, 'syncplay:invite', {
    conversationId,
    requestId: 'ca32f5bf-ef5e-4411-8024-b0527d880921'
  });
  const declined = await emit(declinedHarness.inviteeSocket, 'syncplay:decline', {
    sessionId: first.session.sessionId
  });
  assert.equal(declined.session.status, 'declined');

  const second = await emit(declinedHarness.hostSocket, 'syncplay:invite', {
    conversationId,
    requestId: 'ca32f5bf-ef5e-4411-8024-b0527d880922'
  });
  const cancelled = await emit(declinedHarness.hostSocket, 'syncplay:cancel', {
    sessionId: second.session.sessionId
  });
  assert.equal(cancelled.session.status, 'cancelled');
});

test('both participants can synchronize queue and playback state with optimistic sequence checks', async () => {
  const harness = createHarness({ playbackAvailable: () => true, currentTime: 1_000 });
  const invitation = await emit(harness.hostSocket, 'syncplay:invite', {
    conversationId,
    requestId: 'ca32f5bf-ef5e-4411-8024-b0527d880923'
  });
  const accepted = await emit(harness.inviteeSocket, 'syncplay:accept', {
    sessionId: invitation.session.sessionId
  });
  const added = await emit(harness.inviteeSocket, 'syncplay:queue', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880924',
    expectedSequence: accepted.session.sequence,
    action: 'add',
    item: track
  });
  assert.equal(added.session.queue.length, 1);
  assert.equal(added.session.currentTrackIndex, 0);

  const playing = await emit(harness.hostSocket, 'syncplay:command', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880925',
    expectedSequence: added.session.sequence,
    action: 'play'
  });
  assert.equal(playing.session.playback.state, 'playing');
  assert.equal(playing.session.playback.positionMs, 0);
  assert.equal(new Date(playing.session.playback.anchorAt).getTime(), 2_500);

  const paused = await emit(harness.inviteeSocket, 'syncplay:command', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880926',
    expectedSequence: playing.session.sequence,
    action: 'pause'
  });
  assert.equal(paused.session.playback.state, 'paused');
  assert.ok(paused.session.playback.positionMs >= 0);

  const stale = await emit(harness.hostSocket, 'syncplay:command', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880927',
    expectedSequence: playing.session.sequence,
    action: 'next'
  });
  assert.equal(stale.code, 'STALE_STATE');
  assert.equal(stale.session.sequence, paused.session.sequence);

  const removed = await emit(harness.hostSocket, 'syncplay:queue', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880928',
    expectedSequence: paused.session.sequence,
    action: 'remove',
    itemId: track.itemId
  });
  assert.equal(removed.session.queue.length, 0);
  assert.equal(removed.session.currentTrackIndex, -1);

  const recovered = await emit(harness.inviteeSocket, 'syncplay:resync', {});
  assert.equal(recovered.ok, true);
  assert.equal(recovered.sessions[0].status, 'active');
  assert.equal(recovered.sessions[0].sequence, removed.session.sequence);

  const reconnectedInvitee = harness.registerSocket(inviteeId);
  const reconnectedState = await emit(reconnectedInvitee, 'syncplay:resync', { clientSentAt: 1000 });
  assert.equal(reconnectedState.sessions[0].sessionId, accepted.session.sessionId);
  assert.equal(reconnectedState.sessions[0].sequence, removed.session.sequence);

  const left = await emit(harness.inviteeSocket, 'syncplay:leave', {
    sessionId: accepted.session.sessionId
  });
  assert.equal(left.session.status, 'ended');
  assert.equal(left.session.endReason, 'participant-left');
});

test('playback seek and track navigation update one authoritative sequence for either participant', async () => {
  const harness = createHarness({ playbackAvailable: () => true, currentTime: 5_000 });
  const secondTrack = { ...track, itemId: '4c3a5952-b4d0-41e7-a87d-f442a0401952', providerTrackId: 'track-43', title: 'Second track' };
  const invitation = await emit(harness.hostSocket, 'syncplay:invite', {
    conversationId,
    requestId: 'ca32f5bf-ef5e-4411-8024-b0527d880934'
  });
  const accepted = await emit(harness.inviteeSocket, 'syncplay:accept', { sessionId: invitation.session.sessionId });
  const firstQueued = await emit(harness.hostSocket, 'syncplay:queue', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880935',
    expectedSequence: accepted.session.sequence,
    action: 'add',
    item: track
  });
  const secondQueued = await emit(harness.inviteeSocket, 'syncplay:queue', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880936',
    expectedSequence: firstQueued.session.sequence,
    action: 'add',
    item: secondTrack
  });
  const playing = await emit(harness.hostSocket, 'syncplay:command', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880937',
    expectedSequence: secondQueued.session.sequence,
    action: 'play'
  });
  const seek = await emit(harness.inviteeSocket, 'syncplay:command', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880938',
    expectedSequence: playing.session.sequence,
    action: 'seek',
    positionMs: 42_000
  });
  assert.equal(seek.session.playback.state, 'playing');
  assert.equal(seek.session.playback.positionMs, 42_000);

  const next = await emit(harness.hostSocket, 'syncplay:command', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880939',
    expectedSequence: seek.session.sequence,
    action: 'next'
  });
  assert.equal(next.session.currentTrackIndex, 1);
  assert.equal(next.session.playback.positionMs, 0);

  const previousPayload = {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880940',
    expectedSequence: next.session.sequence,
    action: 'previous'
  };
  const previous = await emit(harness.inviteeSocket, 'syncplay:command', previousPayload);
  assert.equal(previous.session.currentTrackIndex, 0);
  const retriedPrevious = await emit(harness.inviteeSocket, 'syncplay:command', previousPayload);
  assert.equal(retriedPrevious.session.sequence, previous.session.sequence);
  assert.equal(retriedPrevious.session.currentTrackIndex, 0);
});

test('expired invitations cannot be accepted and can be replaced', async () => {
  const harness = createHarness({ currentTime: 10_000 });
  const invitation = await emit(harness.hostSocket, 'syncplay:invite', {
    conversationId,
    requestId: 'ca32f5bf-ef5e-4411-8024-b0527d880941'
  });
  harness.advanceTime(2 * 60 * 1000 + 1);
  const expired = await emit(harness.inviteeSocket, 'syncplay:accept', {
    sessionId: invitation.session.sessionId
  });
  assert.equal(expired.code, 'SESSION_EXPIRED');
  const replacement = await emit(harness.hostSocket, 'syncplay:invite', {
    conversationId,
    requestId: 'ca32f5bf-ef5e-4411-8024-b0527d880942'
  });
  assert.equal(replacement.ok, true);
  assert.notEqual(replacement.session.sessionId, invitation.session.sessionId);
});

test('playback is refused until a provider is available and queue input is strict', async () => {
  const harness = createHarness();
  const invitation = await emit(harness.hostSocket, 'syncplay:invite', {
    conversationId,
    requestId: 'ca32f5bf-ef5e-4411-8024-b0527d880929'
  });
  const accepted = await emit(harness.inviteeSocket, 'syncplay:accept', {
    sessionId: invitation.session.sessionId
  });
  const added = await emit(harness.hostSocket, 'syncplay:queue', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880930',
    expectedSequence: accepted.session.sequence,
    action: 'add',
    item: track
  });
  const play = await emit(harness.hostSocket, 'syncplay:command', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880931',
    expectedSequence: added.session.sequence,
    action: 'play'
  });
  assert.equal(play.code, 'PROVIDER_UNAVAILABLE');

  const badQueueItem = await emit(harness.inviteeSocket, 'syncplay:queue', {
    sessionId: accepted.session.sessionId,
    commandId: 'ca32f5bf-ef5e-4411-8024-b0527d880932',
    expectedSequence: added.session.sequence,
    action: 'add',
    item: { ...track, artworkUrl: 'http://not-secure.example/art.png' }
  });
  assert.equal(badQueueItem.code, 'INVALID_REQUEST');
});

test('server playback position is projected from the authoritative timestamp and capped at track end', () => {
  const session = {
    _id: 'session-id',
    requestId: 'ca32f5bf-ef5e-4411-8024-b0527d880933',
    conversationId,
    hostId,
    inviteeId,
    status: 'active',
    sequence: 4,
    queue: [track],
    currentTrackIndex: 0,
    playback: { state: 'playing', positionMs: 177_000, anchorAt: new Date(10_000) },
    expiresAt: new Date(90_000)
  };
  assert.equal(syncPlay.getPlaybackPosition(session, 11_000), 178_000);
  assert.equal(syncPlay.getPlaybackPosition(session, 20_000), track.durationMs);
  assert.equal(syncPlay.serializeSyncPlaySession(session, 11_000).playback.positionMs, 178_000);
});

test('persistent sessions enforce one active session per conversation and participant and expire through TTL', () => {
  const indexes = SyncPlaySession.schema.indexes();
  const conversationIndex = indexes.find(([, options]) => options.name === 'one_current_syncplay_per_conversation');
  const participantIndex = indexes.find(([, options]) => options.name === 'one_current_syncplay_per_user');
  const expiryIndex = indexes.find(([, options]) => options.name === 'syncplay_session_expiry');
  assert.equal(conversationIndex[1].unique, true);
  assert.equal(participantIndex[1].unique, true);
  assert.equal(expiryIndex[1].expireAfterSeconds, 0);
});
