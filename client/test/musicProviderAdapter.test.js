import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MusicProviderAdapter,
  MusicProviderPendingError,
  musicProviderAdapter
} from '../src/utils/musicProviderAdapter.js';

test('the pending provider adapter advertises no unsupported playback capabilities', () => {
  assert.deepEqual(musicProviderAdapter.capabilities, {
    catalog: false,
    playback: false,
    scheduledPlayback: false,
    playbackRateCorrection: false,
    backgroundPlayback: false,
    lockScreenControls: false
  });
});

test('unconfigured music operations fail explicitly without creating playback', async () => {
  const adapter = new MusicProviderAdapter();
  await assert.rejects(adapter.authorize(), MusicProviderPendingError);
  await assert.rejects(adapter.search('track'), MusicProviderPendingError);
  await assert.rejects(adapter.prepare({ providerTrackId: 'track-id' }), MusicProviderPendingError);
  await assert.rejects(adapter.play(), MusicProviderPendingError);
  await assert.rejects(adapter.seek(1000), MusicProviderPendingError);
});
