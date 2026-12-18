import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyProviderDriftCorrection,
  calculateDriftCorrection,
  estimateSyncPlayPosition,
  synchronizeProviderPlayback
} from '../src/utils/syncPlayClock.js';

test('authoritative server position advances locally and is capped at track duration', () => {
  const snapshot = {
    status: 'active',
    playback: { state: 'playing', positionMs: 1000 },
    queue: [{ durationMs: 5000 }],
    currentTrackIndex: 0
  };
  assert.equal(estimateSyncPlayPosition(snapshot, 1000, 2500), 2500);
  assert.equal(estimateSyncPlayPosition(snapshot, 1000, 6000), 5000);
  assert.equal(estimateSyncPlayPosition({ ...snapshot, playback: { state: 'paused', positionMs: 1000 } }, 1000, 2500), 1000);
  assert.equal(estimateSyncPlayPosition({
    ...snapshot,
    serverTime: new Date(1000).toISOString()
  }, 1000, 4000, -2000), 2000);
});

test('small drift is ignored, moderate drift uses bounded rate correction, and large drift seeks', () => {
  assert.deepEqual(calculateDriftCorrection(1100, 1000), {
    driftMs: 100,
    action: 'none',
    playbackRate: 1
  });
  const moderate = calculateDriftCorrection(1600, 1000);
  assert.equal(moderate.action, 'rate');
  assert.ok(moderate.playbackRate < 1);
  assert.ok(moderate.playbackRate >= 0.96);
  assert.deepEqual(calculateDriftCorrection(3000, 1000, false), {
    driftMs: 2000,
    action: 'seek',
    positionMs: 1000,
    playbackRate: 1
  });
});

test('drift correction does not call an absent audio provider', async () => {
  const adapter = {
    capabilities: { playback: false },
    getPosition() { throw new Error('Must not attempt playback.'); }
  };
  assert.deepEqual(
    await applyProviderDriftCorrection(adapter, { status: 'active', playback: { state: 'playing' } }, 0),
    { action: 'unavailable' }
  );
});

test('provider session restoration prepares the track and schedules against server time', async () => {
  const operations = [];
  const adapter = {
    capabilities: { playback: true, playbackRateCorrection: true },
    async isAvailable(track) { operations.push(['available', track.providerTrackId]); return true; },
    async prepare(track) { operations.push(['prepare', track.providerTrackId]); },
    async playAt(track, startAt) { operations.push(['schedule', track.providerTrackId, startAt]); },
    async seek(positionMs) { operations.push(['seek', positionMs]); },
    async pause() { operations.push(['pause']); },
    async play() { operations.push(['play']); },
    async getPosition() { return 1000; },
    async setPlaybackRate(rate) { operations.push(['rate', rate]); }
  };
  const nowMs = 100_000;
  const snapshot = {
    status: 'active',
    providerPlaybackAvailable: true,
    serverTime: new Date(nowMs).toISOString(),
    queue: [{ providerId: 'provider', providerTrackId: 'track', durationMs: 180_000 }],
    currentTrackIndex: 0,
    playback: { state: 'playing', positionMs: 0, anchorAt: new Date(nowMs + 2_000).toISOString() }
  };
  const result = await synchronizeProviderPlayback(adapter, snapshot, nowMs, 100);
  assert.deepEqual(result, { action: 'scheduled', startAt: 101_900 });
  assert.deepEqual(operations, [['available', 'track'], ['prepare', 'track'], ['seek', 100], ['schedule', 'track', 101_900]]);
});

test('provider session restoration seeks and pauses the selected track without starting audio', async () => {
  const operations = [];
  const adapter = {
    capabilities: { playback: true },
    async isAvailable() { return true; },
    async prepare() { operations.push('prepare'); },
    async seek(positionMs) { operations.push(['seek', positionMs]); },
    async pause() { operations.push('pause'); },
    async play() { operations.push('play'); }
  };
  const result = await synchronizeProviderPlayback(adapter, {
    status: 'active',
    providerPlaybackAvailable: true,
    serverTime: new Date(5000).toISOString(),
    queue: [{ providerId: 'provider', providerTrackId: 'track', durationMs: 60_000 }],
    currentTrackIndex: 0,
    playback: { state: 'paused', positionMs: 9000, anchorAt: null }
  }, 5000);
  assert.deepEqual(result, { action: 'paused', positionMs: 9000 });
  assert.deepEqual(operations, ['prepare', ['seek', 9000], 'pause']);
});
