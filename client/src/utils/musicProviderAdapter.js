export class MusicProviderPendingError extends Error {
  constructor() {
    super('Licensed music playback is not configured for TwoTalk yet.');
    this.name = 'MusicProviderPendingError';
  }
}

export class MusicProviderAdapter {
  get capabilities() {
    return {
      catalog: false,
      playback: false,
      scheduledPlayback: false,
      playbackRateCorrection: false,
      backgroundPlayback: false,
      lockScreenControls: false
    };
  }

  async authorize() { throw new MusicProviderPendingError(); }
  async search() { throw new MusicProviderPendingError(); }
  async getTrack() { throw new MusicProviderPendingError(); }
  async isAvailable() { throw new MusicProviderPendingError(); }
  async prepare() { throw new MusicProviderPendingError(); }
  async playAt() { throw new MusicProviderPendingError(); }
  async play() { throw new MusicProviderPendingError(); }
  async pause() { throw new MusicProviderPendingError(); }
  async seek() { throw new MusicProviderPendingError(); }
  async getPosition() { throw new MusicProviderPendingError(); }
  async setPlaybackRate() { throw new MusicProviderPendingError(); }
  subscribe() { throw new MusicProviderPendingError(); }
  async dispose() { return undefined; }
}

export const musicProviderAdapter = new MusicProviderAdapter();
