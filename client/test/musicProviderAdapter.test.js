import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AppleMusicError,
  MusicProviderAdapter,
  musicProviderAdapter
} from '../src/utils/musicProviderAdapter.js';

const song = {
  id: 'song-123',
  attributes: {
    name: 'Test song',
    artistName: 'Test artist',
    albumName: 'Test album',
    durationInMillis: 180_000,
    playParams: { id: 'song-123', kind: 'song' },
    artwork: { url: 'https://example.test/{w}x{h}bb.{f}' }
  }
};

function createMusicKit({ subscribed = true, startsPlayback = true, apiMusic } = {}) {
  const calls = [];
  const instance = {
    isPlaying: false,
    currentPlaybackTime: 0,
    currentPlaybackDuration: 180,
    isAuthorized: false,
    storefrontId: 'us',
    api: {
      music: apiMusic ?? (async (...args) => {
        calls.push(['music', ...args]);
        return { data: { results: { songs: { data: [song] } } } };
      })
    },
    async authorize() {
      this.isAuthorized = true;
      return 'provider-managed-user-token';
    },
    async hasMusicSubscription() {
      return subscribed;
    },
    playbackMode: null,
    async unauthorize() {
      this.isAuthorized = false;
    },
    async setQueue(queue) {
      calls.push(['setQueue', queue]);
    },
    async play() {
      if (startsPlayback) this.isPlaying = true;
    },
    async pause() {
      this.isPlaying = false;
    },
    async seekToTime(seconds) {
      this.currentPlaybackTime = seconds;
    }
  };
  const configurations = [];
  return {
    calls,
    configurations,
    sdk: {
      PlaybackMode: { FULL_PLAYBACK_ONLY: 2 },
      async configure(configuration) { configurations.push(configuration); },
      getInstance() { return instance; }
    },
    instance
  };
}

function createAdapter(options = {}) {
  const musicKit = createMusicKit(options);
  let tokenRequests = 0;
  const now = options.now ?? (() => Date.now());
  const adapter = new MusicProviderAdapter({
    now,
    fetchDeveloperToken: async () => {
      tokenRequests += 1;
      return {
        developerToken: `test-developer-token-${tokenRequests}`,
        expiresAt: new Date(now() + (options.tokenLifetimeMs ?? 900_000)).toISOString()
      };
    },
    loadSdk: async () => musicKit.sdk
  });
  return { adapter, musicKit, get tokenRequests() { return tokenRequests; } };
}

test('MusicKit initializes only after fetching a developer token and does not retain a Music User Token', async () => {
  const order = [];
  const musicKit = createMusicKit();
  const adapter = new MusicProviderAdapter({
    fetchDeveloperToken: async () => {
      order.push('token');
      return { developerToken: 'short-lived-token', expiresAt: new Date(Date.now() + 60_000).toISOString() };
    },
    loadSdk: async () => {
      order.push('sdk');
      return musicKit.sdk;
    }
  });

  const state = await adapter.authorize();

  assert.deepEqual(order, ['token', 'sdk']);
  assert.equal(state.authorized, true);
  assert.equal(state.subscriptionStatus, 'subscribed');
  assert.equal(adapter.capabilities.playback, true);
  assert.equal(musicKit.instance.playbackMode, 2);
  assert.equal('userToken' in adapter, false);
  assert.equal(musicKit.configurations[0].developerToken, 'short-lived-token');
});

test('missing backend credentials are reported before the Apple SDK is loaded', async () => {
  let sdkLoaded = false;
  const adapter = new MusicProviderAdapter({
    fetchDeveloperToken: async () => {
      throw Object.assign(new Error('Apple Music is not configured on the server.'), { status: 503 });
    },
    loadSdk: async () => {
      sdkLoaded = true;
      return createMusicKit().sdk;
    }
  });

  await assert.rejects(adapter.authorize(), (error) => error.code === 'PROVIDER_NOT_CONFIGURED');
  assert.equal(sdkLoaded, false);
});

test('catalog search returns Apple Music metadata and marks tracks playable only for subscribers', async () => {
  const { adapter, musicKit } = createAdapter();
  await adapter.authorize();

  const [track] = await adapter.search('Test song');

  assert.equal(track.title, 'Test song');
  assert.equal(track.artist, 'Test artist');
  assert.equal(track.album, 'Test album');
  assert.equal(track.artworkUrl, 'https://example.test/320x320bb.jpg');
  assert.equal(track.canPlay, true);
  assert.equal(track.durationMs, 180_000);
  assert.equal(musicKit.calls[0][1], '/v1/catalog/us/search');
  assert.deepEqual(musicKit.calls[0][2], { term: 'Test song', types: 'songs', limit: 25 });
});

test('catalog entries without an active Apple Music subscription cannot play', async () => {
  const { adapter, musicKit } = createAdapter({ subscribed: false });
  await adapter.authorize();
  const [track] = await adapter.search('Test song');

  assert.equal(track.canPlay, false);
  await assert.rejects(adapter.playTrack(track), (error) => error.code === 'SUBSCRIPTION_REQUIRED');
  assert.equal(musicKit.calls.some(([operation]) => operation === 'setQueue'), false);
});

test('authorization cancellation is surfaced without storing the provider token', async () => {
  const { adapter, musicKit } = createAdapter();
  musicKit.instance.authorize = async () => {
    throw Object.assign(new Error('cancelled'), { code: 'AUTHORIZATION_CANCELLED' });
  };

  await assert.rejects(adapter.authorize(), (error) => (
    error instanceof AppleMusicError
    && error.code === 'AUTHORIZATION_CANCELLED'
    && error.message === 'Apple Music authorization was cancelled.'
  ));
  assert.equal('userToken' in adapter, false);
});

test('authorization is not reported as connected unless MusicKit confirms it', async () => {
  const { adapter, musicKit } = createAdapter();
  musicKit.instance.authorize = async () => 'provider-managed-user-token';
  await assert.rejects(adapter.authorize(), (error) => error.code === 'AUTHORIZATION_FAILED');
  assert.equal(adapter.getPlaybackState().authorized, false);
});

test('Apple Music authorization can be explicitly revoked', async () => {
  const { adapter, musicKit } = createAdapter();
  await adapter.authorize();
  assert.equal(adapter.getPlaybackState().authorized, true);

  await adapter.unauthorize();

  assert.equal(musicKit.instance.isAuthorized, false);
  assert.equal(adapter.getPlaybackState().authorized, false);
  assert.equal(adapter.getPlaybackState().track, null);
});

test('catalog errors and failed player starts are reported instead of showing playback', async () => {
  const apiFailure = createAdapter({
    apiMusic: async () => { throw Object.assign(new Error('rate limited'), { status: 429 }); }
  });
  await apiFailure.adapter.authorize();
  await assert.rejects(apiFailure.adapter.search('song'), (error) => error.code === 'RATE_LIMITED');

  const forbiddenCatalog = createAdapter({
    apiMusic: async () => { throw Object.assign(new Error('forbidden'), { status: 403 }); }
  });
  await forbiddenCatalog.adapter.authorize();
  await assert.rejects(forbiddenCatalog.adapter.search('song'), (error) => (
    error.code === 'PROVIDER_ERROR'
    && error.message === 'Apple Music could not search the catalog. Check the track availability and try again.'
  ));

  const playbackFailure = createAdapter({ startsPlayback: false });
  await playbackFailure.adapter.authorize();
  const [track] = await playbackFailure.adapter.search('song');
  await assert.rejects(
    playbackFailure.adapter.playTrack(track),
    (error) => error.code === 'PLAYBACK_NOT_STARTED'
  );
  assert.equal(playbackFailure.adapter.getPlaybackState().isPlaying, false);
  assert.equal(playbackFailure.adapter.getPlaybackState().track.title, 'Test song');
  assert.equal(playbackFailure.adapter.getPlaybackState().state, 'paused');
});

test('local play, pause, and seeking reflect the MusicKit player state', async () => {
  const { adapter, musicKit } = createAdapter();
  await adapter.authorize();
  const [track] = await adapter.search('song');

  await adapter.playTrack(track);
  assert.equal(adapter.getPlaybackState().state, 'playing');
  await adapter.seek(30_000);
  assert.equal(adapter.getPlaybackState().positionMs, 30_000);
  await adapter.pause();
  assert.equal(adapter.getPlaybackState().state, 'paused');
  assert.deepEqual(musicKit.calls.find(([operation]) => operation === 'setQueue')[1], { song: 'song-123' });
});

test('local next and previous controls follow the current device queue', async () => {
  const { adapter, musicKit } = createAdapter();
  const secondTrack = { ...normalizeTestTrack(), providerTrackId: 'song-456', title: 'Second song' };
  await adapter.authorize();
  await adapter.playTrack({ ...normalizeTestTrack(), providerTrackId: 'song-123' }, [
    { ...normalizeTestTrack(), providerTrackId: 'song-123' },
    secondTrack
  ]);
  assert.equal(adapter.getPlaybackState().hasNext, true);

  await adapter.skip(1);
  assert.equal(adapter.getPlaybackState().track.providerTrackId, 'song-456');
  assert.equal(adapter.getPlaybackState().hasPrevious, true);
  await adapter.skip(-1);
  assert.equal(adapter.getPlaybackState().track.providerTrackId, 'song-123');
  assert.deepEqual(
    musicKit.calls.filter(([operation]) => operation === 'setQueue').map(([, queue]) => queue.song),
    ['song-123', 'song-456', 'song-123']
  );
});

test('developer tokens are refreshed before expiry and shared playback remains policy-gated', async () => {
  let nowMs = Date.now();
  const fixture = createAdapter({
    now: () => nowMs,
    tokenLifetimeMs: 30_000
  });
  await fixture.adapter.authorize();
  assert.equal(fixture.tokenRequests, 1);
  nowMs += 1_000;
  await fixture.adapter.search('song');
  assert.equal(fixture.tokenRequests, 2);
  assert.equal(fixture.adapter.capabilities.sharedPlayback, false);
  assert.equal(fixture.adapter.capabilities.backgroundPlayback, false);
  assert.equal(fixture.adapter.capabilities.lockScreenControls, false);
  await assert.rejects(fixture.adapter.playAt(), (error) => error.code === 'SHARED_PLAYBACK_DISABLED');
});

test('an expired developer token is refreshed and the catalog request is retried once', async () => {
  let failedFirstRequest = false;
  const fixture = createAdapter({
    apiMusic: async () => {
      if (!failedFirstRequest) {
        failedFirstRequest = true;
        throw Object.assign(new Error('expired developer token'), { status: 401 });
      }
      return { data: { results: { songs: { data: [song] } } } };
    }
  });
  await fixture.adapter.authorize();

  const results = await fixture.adapter.search('song');

  assert.equal(results.length, 1);
  assert.equal(fixture.tokenRequests, 2);
});

function normalizeTestTrack() {
  return {
    providerId: 'apple-music',
    providerTrackId: 'song-123',
    title: 'Test song',
    artist: 'Test artist',
    album: 'Test album',
    artworkUrl: '',
    durationMs: 180_000,
    canPlay: true,
    hasPlayParams: true
  };
}
