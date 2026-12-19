import { api } from '../services/api.js';

const musicKitScriptUrl = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';
const tokenRefreshWindowMs = 60_000;
let musicKitScriptPromise;

function loadMusicKitSdk() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Apple Music playback is available only in a browser.'));
  }
  if (window.MusicKit?.configure) return Promise.resolve(window.MusicKit);
  if (musicKitScriptPromise) return musicKitScriptPromise;

  musicKitScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = musicKitScriptUrl;
    script.async = true;
    script.onload = () => {
      if (window.MusicKit?.configure) resolve(window.MusicKit);
      else reject(new Error('The official Apple MusicKit library did not initialize.'));
    };
    script.onerror = () => reject(new Error('The official Apple MusicKit library could not be loaded.'));
    document.head.appendChild(script);
  }).catch((error) => {
    musicKitScriptPromise = undefined;
    throw error;
  });
  return musicKitScriptPromise;
}

function errorCode(error) {
  return [error?.code, error?.name, error?.reason]
    .filter((value) => typeof value === 'string')
    .join(' ')
    .toUpperCase();
}

function isAuthorizationCancellation(error) {
  return errorCode(error).includes('CANCEL')
    || errorCode(error).includes('ABORT')
    || /cancel|abort/i.test(typeof error?.message === 'string' ? error.message : '');
}

export class AppleMusicError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AppleMusicError';
    this.code = code;
  }
}

function mapProviderError(error, operation) {
  if (error instanceof AppleMusicError) return error;
  const code = errorCode(error);
  if (code.includes('SUBSCRIPTION')) {
    return new AppleMusicError('SUBSCRIPTION_REQUIRED', 'An active Apple Music subscription is required to play this track.');
  }
  if (error?.status === 401 || code.includes('AUTHORIZATION')) {
    return new AppleMusicError('AUTHORIZATION_EXPIRED', 'Apple Music authorization expired. Disconnect and connect again.');
  }
  if (error?.status === 429) {
    return new AppleMusicError('RATE_LIMITED', 'Apple Music is receiving too many requests. Try again shortly.');
  }
  return new AppleMusicError(
    'PROVIDER_ERROR',
    `Apple Music could not ${operation}. Check the track availability and try again.`
  );
}

function artworkUrl(attributes) {
  const url = attributes.artwork?.url;
  return typeof url === 'string'
    ? url.replaceAll('{w}', '320').replaceAll('{h}', '320').replaceAll('{f}', 'jpg')
    : '';
}

function normalizeSong(song, subscribed) {
  const attributes = song.attributes ?? {};
  const playParams = attributes.playParams;
  return {
    providerId: 'apple-music',
    providerTrackId: playParams?.id ?? song.id,
    title: attributes.name ?? 'Unknown track',
    artist: attributes.artistName ?? 'Unknown artist',
    album: attributes.albumName ?? '',
    artworkUrl: artworkUrl(attributes),
    durationMs: Number.isFinite(attributes.durationInMillis) ? attributes.durationInMillis : 0,
    canPlay: Boolean(subscribed && playParams?.id),
    hasPlayParams: Boolean(playParams?.id)
  };
}

export class MusicProviderAdapter {
  constructor({
    fetchDeveloperToken = () => api.get('/music/apple/developer-token'),
    loadSdk = loadMusicKitSdk,
    now = () => Date.now()
  } = {}) {
    this.fetchDeveloperToken = fetchDeveloperToken;
    this.loadSdk = loadSdk;
    this.now = now;
    this.MusicKit = null;
    this.instance = null;
    this.tokenExpiresAt = 0;
    this.authorized = false;
    this.subscriptionStatus = 'unknown';
    this.track = null;
    this.localQueue = [];
    this.listeners = new Set();
    this.mediaSessionActions = [];
    this.lastError = '';
  }

  get capabilities() {
    const authorized = this.authorized && Boolean(this.instance?.isAuthorized);
    return {
      catalog: Boolean(authorized && this.instance),
      playback: Boolean(
        authorized
        && this.instance
        && typeof this.instance.setQueue === 'function'
        && typeof this.instance.play === 'function'
      ),
      sharedPlayback: false,
      scheduledPlayback: false,
      playbackRateCorrection: false,
      mediaSessionControls: this.mediaSessionActions.length > 0,
      backgroundPlayback: false,
      lockScreenControls: false
    };
  }

  async _initialize(force = false) {
    if (!force && this.instance && this.tokenExpiresAt - this.now() > tokenRefreshWindowMs) {
      return this.instance;
    }

    let tokenResponse;
    try {
      tokenResponse = await this.fetchDeveloperToken();
    } catch (error) {
      if (error?.status === 503) {
        throw new AppleMusicError('PROVIDER_NOT_CONFIGURED', error.message);
      }
      throw new AppleMusicError('TOKEN_REQUEST_FAILED', 'Unable to obtain an Apple Music developer token.');
    }
    if (typeof tokenResponse?.developerToken !== 'string'
      || !tokenResponse.developerToken.trim()
      || !Number.isFinite(Date.parse(tokenResponse.expiresAt))
      || Date.parse(tokenResponse.expiresAt) <= this.now()) {
      throw new AppleMusicError('INVALID_DEVELOPER_TOKEN', 'The server returned an invalid Apple Music developer token.');
    }

    const previouslyAuthorized = this.authorized;
    try {
      this.MusicKit = await this.loadSdk();
      await this.MusicKit.configure({
        developerToken: tokenResponse.developerToken,
        app: { name: 'TwoTalk', build: '1.0.0' }
      });
      this.instance = this.MusicKit.getInstance();
      const fullPlaybackMode = this.MusicKit.PlaybackMode?.FULL_PLAYBACK_ONLY;
      if (fullPlaybackMode === undefined) {
        throw new Error('The MusicKit SDK does not expose full-song playback mode.');
      }
      this.instance.playbackMode = fullPlaybackMode;
      this.tokenExpiresAt = Date.parse(tokenResponse.expiresAt);
      this.authorized = previouslyAuthorized;
      this._installMediaSessionActions();
      return this.instance;
    } catch {
      throw new AppleMusicError('SDK_INITIALIZATION_FAILED', 'Apple Music could not be initialized. Try again later.');
    }
  }

  async _request(operation, action) {
    await this._initialize();
    try {
      return await operation();
    } catch (error) {
      if (error?.status === 401 || errorCode(error).includes('DEVELOPER_TOKEN')) {
        await this._initialize(true);
        try {
          return await operation();
        } catch (retryError) {
          const mappedError = mapProviderError(retryError, action);
          if (mappedError.code === 'AUTHORIZATION_EXPIRED') {
            this.authorized = false;
            this.subscriptionStatus = 'unknown';
            this._notify();
          }
          throw mappedError;
        }
      }
      throw mapProviderError(error, action);
    }
  }

  _requireAuthorization() {
    if (!this.authorized || !this.instance?.isAuthorized) {
      throw new AppleMusicError('AUTHORIZATION_REQUIRED', 'Connect your Apple Music account to continue.');
    }
  }

  async _checkSubscription() {
    try {
      const subscribed = await this.instance.hasMusicSubscription();
      this.subscriptionStatus = subscribed ? 'subscribed' : 'not-subscribed';
    } catch {
      this.subscriptionStatus = 'unknown';
    }
  }

  async authorize() {
    await this._initialize();
    try {
      await this.instance.authorize();
    } catch (error) {
      if (isAuthorizationCancellation(error)) {
        throw new AppleMusicError('AUTHORIZATION_CANCELLED', 'Apple Music authorization was cancelled.');
      }
      if (errorCode(error).includes('AUTHORIZATION')) {
        throw new AppleMusicError('AUTHORIZATION_FAILED', 'Apple Music authorization could not be completed. Try again.');
      }
      throw mapProviderError(error, 'connect your Apple Music account');
    }
    if (!this.instance.isAuthorized) {
      throw new AppleMusicError('AUTHORIZATION_FAILED', 'Apple Music did not authorize this account.');
    }
    this.authorized = true;
    await this._checkSubscription();
    this.lastError = '';
    this._notify();
    return this.getPlaybackState();
  }

  async unauthorize() {
    if (!this.instance || typeof this.instance.unauthorize !== 'function') {
      throw new AppleMusicError('UNAUTHORIZATION_UNAVAILABLE', 'Apple Music could not disconnect this account.');
    }
    try {
      await this.instance.unauthorize();
    } catch (error) {
      throw mapProviderError(error, 'disconnect your Apple Music account');
    }
    if (this.instance.isAuthorized) {
      throw new AppleMusicError('UNAUTHORIZATION_FAILED', 'Apple Music did not disconnect this account.');
    }
    this.authorized = false;
    this.subscriptionStatus = 'unknown';
    this.track = null;
    this.localQueue = [];
    this._clearMediaSession();
    this._notify();
  }

  async search(query) {
    this._requireAuthorization();
    const term = String(query ?? '').trim();
    if (!term) return [];
    const storefront = this.instance.storefrontId;
    if (!storefront) {
      throw new AppleMusicError('STOREFRONT_UNAVAILABLE', 'Apple Music could not determine your catalog region.');
    }
    const response = await this._request(
      () => this.instance.api.music(`/v1/catalog/${storefront}/search`, {
        term,
        types: 'songs',
        limit: 25
      }),
      'search the catalog'
    );
    const songs = response?.data?.results?.songs?.data ?? [];
    return songs.map((song) => normalizeSong(song, this.subscriptionStatus === 'subscribed'));
  }

  async getTrack(providerId, providerTrackId) {
    this._requireAuthorization();
    if (providerId !== 'apple-music' || !providerTrackId) return null;
    const storefront = this.instance.storefrontId;
    if (!storefront) {
      throw new AppleMusicError('STOREFRONT_UNAVAILABLE', 'Apple Music could not determine your catalog region.');
    }
    const response = await this._request(
      () => this.instance.api.music(
        `/v1/catalog/${storefront}/songs/${encodeURIComponent(providerTrackId)}`
      ),
      'load this track'
    );
    const song = response?.data?.[0];
    return song ? normalizeSong(song, this.subscriptionStatus === 'subscribed') : null;
  }

  async isAvailable(track) {
    this._requireAuthorization();
    return Boolean(
      this.subscriptionStatus === 'subscribed'
      && track?.providerId === 'apple-music'
      && track.providerTrackId
    );
  }

  async prepare(track) {
    if (!await this.isAvailable(track)) {
      throw new AppleMusicError('SUBSCRIPTION_REQUIRED', 'An active Apple Music subscription is required to play this track.');
    }
    await this._request(
      () => this.instance.setQueue({ song: track.providerTrackId }),
      'prepare this track'
    );
  }

  async playAt() {
    throw new AppleMusicError(
      'SHARED_PLAYBACK_DISABLED',
      'Cross-user synchronized Apple Music playback is disabled pending Apple clarification.'
    );
  }

  async playTrack(track, queue = [track]) {
    if (!await this.isAvailable(track)) {
      throw new AppleMusicError('SUBSCRIPTION_REQUIRED', 'An active Apple Music subscription is required to play this track.');
    }
    await this._request(
      () => this.instance.setQueue({ song: track.providerTrackId }),
      'load this track'
    );
    const validQueue = Array.isArray(queue)
      ? queue.filter((item) => item?.providerId === 'apple-music' && item.providerTrackId)
      : [];
    this.localQueue = validQueue.length ? validQueue : [track];
    const index = this.localQueue.findIndex((item) => item.providerTrackId === track.providerTrackId);
    if (index < 0) this.localQueue = [track];
    this.track = track;
    this._updateMediaSession();
    this._notify();
    await this._request(async () => {
      await this.instance.play();
      if (!this.instance.isPlaying) {
        throw new AppleMusicError('PLAYBACK_NOT_STARTED', 'Apple Music did not start playback.');
      }
    }, 'start playback');
    this.lastError = '';
    this._updateMediaSession();
    this._notify();
    return this.getPlaybackState();
  }

  async play() {
    this._requireAuthorization();
    if (!this.track) {
      throw new AppleMusicError('NO_TRACK_SELECTED', 'Choose a track before starting playback.');
    }
    await this._request(async () => {
      await this.instance.play();
      if (!this.instance.isPlaying) {
        throw new AppleMusicError('PLAYBACK_NOT_STARTED', 'Apple Music did not start playback.');
      }
    }, 'resume playback');
    this.lastError = '';
    this._updateMediaSession();
    this._notify();
    return this.getPlaybackState();
  }

  async pause() {
    this._requireAuthorization();
    await this._request(() => this.instance.pause(), 'pause playback');
    if (this.instance.isPlaying) {
      throw new AppleMusicError('PLAYBACK_NOT_PAUSED', 'Apple Music did not pause playback.');
    }
    this._updateMediaSession();
    this._notify();
    return this.getPlaybackState();
  }

  async seek(positionMs) {
    this._requireAuthorization();
    if (!this.track) {
      throw new AppleMusicError('NO_TRACK_SELECTED', 'Choose a track before seeking.');
    }
    const durationMs = this.track.durationMs || this.getPlaybackState().durationMs;
    const boundedPositionMs = Math.max(0, Math.min(Number(positionMs) || 0, durationMs || Number.MAX_SAFE_INTEGER));
    await this._request(
      () => this.instance.seekToTime(boundedPositionMs / 1000),
      'seek within this track'
    );
    this._updateMediaSession();
    this._notify();
    return this.getPlaybackState();
  }

  async skip(direction) {
    const currentIndex = this.localQueue.findIndex((item) => item.providerTrackId === this.track?.providerTrackId);
    const nextIndex = currentIndex + direction;
    if (nextIndex < 0 || nextIndex >= this.localQueue.length) {
      throw new AppleMusicError('NO_LOCAL_TRACK', 'There is no other track in this device’s playback queue.');
    }
    return this.playTrack(this.localQueue[nextIndex], this.localQueue);
  }

  setLocalQueue(queue) {
    const validQueue = Array.isArray(queue)
      ? queue.filter((item) => item?.providerId === 'apple-music' && item.providerTrackId)
      : [];
    this.localQueue = validQueue.length ? validQueue : this.track ? [this.track] : [];
    if (this.track && !this.localQueue.some((item) => item.providerTrackId === this.track.providerTrackId)) {
      this.localQueue = [this.track];
    }
    this._notify();
  }

  async getPosition() {
    return this.getPlaybackState().positionMs;
  }

  async setPlaybackRate() {
    throw new AppleMusicError('PLAYBACK_RATE_UNSUPPORTED', 'Apple Music playback-rate correction is not supported.');
  }

  getPlaybackState() {
    const positionMs = Number(this.instance?.currentPlaybackTime) * 1000;
    const durationMs = Number(this.instance?.currentPlaybackDuration) * 1000;
    const isPlaying = Boolean(this.instance?.isPlaying);
    return {
      authorized: Boolean(this.authorized && this.instance?.isAuthorized),
      subscriptionStatus: this.subscriptionStatus,
      track: this.track,
      isPlaying,
      state: isPlaying ? 'playing' : this.track ? 'paused' : 'idle',
      positionMs: Number.isFinite(positionMs) ? Math.max(0, positionMs) : 0,
      durationMs: Number.isFinite(durationMs) && durationMs > 0
        ? durationMs
        : this.track?.durationMs ?? 0,
      hasPrevious: this.localQueue.some((item) => item.providerTrackId === this.track?.providerTrackId)
        && this.localQueue.findIndex((item) => item.providerTrackId === this.track?.providerTrackId) > 0,
      hasNext: this.localQueue.some((item) => item.providerTrackId === this.track?.providerTrackId)
        && this.localQueue.findIndex((item) => item.providerTrackId === this.track?.providerTrackId) < this.localQueue.length - 1,
      mediaSessionActions: [...this.mediaSessionActions],
      error: this.lastError
    };
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async dispose() {}

  _notify() {
    this.listeners.forEach((listener) => listener(this.getPlaybackState()));
  }

  _installMediaSessionActions() {
    if (typeof navigator === 'undefined' || !navigator.mediaSession?.setActionHandler) return;
    const handlers = {
      play: () => this.play(),
      pause: () => this.pause(),
      seekto: (details) => this.seek(details.seekTime * 1000),
      previoustrack: () => this.skip(-1),
      nexttrack: () => this.skip(1)
    };
    const available = [];
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(action, (details) => {
          Promise.resolve(handler(details)).catch((error) => {
            this.lastError = error.message;
            this._notify();
          });
        });
        available.push(action);
      } catch (error) {
        if (error?.name !== 'NotSupportedError' && error?.name !== 'TypeError') throw error;
      }
    }
    this.mediaSessionActions = available;
  }

  _updateMediaSession() {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
    const state = this.getPlaybackState();
    try {
      if (state.track && typeof MediaMetadata === 'function') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: state.track.title,
          artist: state.track.artist,
          album: state.track.album,
          artwork: state.track.artworkUrl
            ? [{ src: state.track.artworkUrl, sizes: '320x320', type: 'image/jpeg' }]
            : []
        });
      }
      if ('playbackState' in navigator.mediaSession) {
        navigator.mediaSession.playbackState = state.state;
      }
      if (state.durationMs > 0 && navigator.mediaSession.setPositionState) {
        navigator.mediaSession.setPositionState({
          duration: state.durationMs / 1000,
          playbackRate: 1,
          position: Math.min(state.positionMs, state.durationMs) / 1000
        });
      }
    } catch (error) {
      if (!['NotSupportedError', 'TypeError', 'RangeError'].includes(error?.name)) throw error;
      this.lastError = 'Browser media controls are unavailable.';
    }
  }

  _clearMediaSession() {
    if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
    try {
      navigator.mediaSession.metadata = null;
      if ('playbackState' in navigator.mediaSession) navigator.mediaSession.playbackState = 'none';
    } catch (error) {
      if (error?.name !== 'NotSupportedError' && error?.name !== 'TypeError') throw error;
    }
    for (const action of this.mediaSessionActions) {
      try {
        navigator.mediaSession.setActionHandler(action, null);
      } catch (error) {
        if (error?.name !== 'NotSupportedError' && error?.name !== 'TypeError') throw error;
      }
    }
    this.mediaSessionActions = [];
  }
}

export const musicProviderAdapter = new MusicProviderAdapter();
