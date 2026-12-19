import { useEffect, useState } from 'react';
import {
  Headphones, Pause, Play, Search, SkipBack, SkipForward, Wifi, WifiOff, X
} from 'lucide-react';
import useAppleMusic from '../hooks/useAppleMusic';

function formatTime(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function toQueueItem(track) {
  return {
    itemId: crypto.randomUUID(),
    providerId: track.providerId,
    providerTrackId: track.providerTrackId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    artworkUrl: track.artworkUrl,
    durationMs: track.durationMs
  };
}

export default function SyncPlayPanel({ conversationId, partner, userId, connected, syncPlay, onClose }) {
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [searchError, setSearchError] = useState('');
  const [query, setQuery] = useState('');
  const [hasSearched, setHasSearched] = useState(false);
  const [seekPosition, setSeekPosition] = useState(null);
  const music = useAppleMusic();
  const session = syncPlay.findForConversation(conversationId);
  const isHost = session?.hostId === String(userId);
  const currentTrack = session?.queue?.[session.currentTrackIndex] ?? null;
  const canEditQueue = Boolean(connected && session?.status === 'active');
  const localPosition = seekPosition ?? music.positionMs;

  useEffect(() => {
    setSeekPosition(null);
  }, [music.track?.providerTrackId]);

  useEffect(() => {
    if (music.track) music.setLocalQueue(session?.status === 'active' ? session.queue : [music.track]);
  }, [music.setLocalQueue, music.track?.providerTrackId, session?.sequence, session?.sessionId, session?.status]);

  async function run(action) {
    setBusy(true);
    setActionError('');
    try {
      await action();
    } catch (error) {
      setActionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function search(event) {
    event.preventDefault();
    setHasSearched(true);
    setSearchError('');
    try {
      await music.search(query);
    } catch (error) {
      setSearchError(error.message);
    }
  }

  async function seekTo(positionMs) {
    setSeekPosition(null);
    await run(() => music.seek(positionMs));
  }

  return (
    <section className="syncplay-panel" aria-label="TwoTalk SyncPlay" aria-busy={busy}>
      <header className="syncplay-panel-header">
        <div className="syncplay-panel-title">
          <span className="syncplay-panel-icon"><Headphones size={18} /></span>
          <div>
            <strong>Music & SyncPlay</strong>
            <span>Apple Music on this device</span>
          </div>
        </div>
        <button type="button" className="icon-button" aria-label="Close SyncPlay" onClick={onClose}>
          <X size={17} />
        </button>
      </header>

      <div className="syncplay-provider-connect">
        <div className="syncplay-provider-status">
          <span className={`syncplay-provider-dot ${music.authorized ? 'is-connected' : ''}`} />
          <span>{music.authorized ? 'Apple Music connected' : 'Apple Music not connected'}</span>
          {music.authorized && (
            <small>
              {music.subscriptionStatus === 'subscribed'
                ? 'Subscription active'
                : music.subscriptionStatus === 'not-subscribed'
                  ? 'Subscription required for full playback'
                  : 'Subscription status unavailable'}
            </small>
          )}
        </div>
        {music.authorized ? (
          <button type="button" className="button syncplay-secondary" disabled={busy} onClick={() => run(music.disconnect)}>
            Disconnect
          </button>
        ) : (
          <button type="button" className="button syncplay-primary" disabled={busy} onClick={() => run(music.connect)}>
            Connect Apple Music
          </button>
        )}
      </div>

      <p className="syncplay-provider-notice">
        Playback is personal to each device. Calls pause Apple Music; resume it manually after the call. Shared queue changes sync between participants, but synchronized Apple Music audio is disabled pending clarification from Apple. Background and lock-screen playback are not guaranteed.
      </p>

      <form className="syncplay-search" onSubmit={search}>
        <input
          id="syncplay-apple-search"
          type="search"
          aria-label="Search Apple Music catalog"
          value={query}
          maxLength={120}
          placeholder="Search songs or artists"
          onChange={(event) => setQuery(event.target.value)}
          disabled={!music.authorized || busy}
        />
        <button type="submit" className="button syncplay-primary" disabled={!music.authorized || busy || music.searching || !query.trim()}>
          <Search size={16} /> {music.searching ? 'Searching' : 'Search'}
        </button>
      </form>

      {searchError && <p className="syncplay-error" role="alert">{searchError}</p>}
      {music.searching && <p className="syncplay-subtle-status" role="status">Searching Apple Music catalog…</p>}
      {hasSearched && !music.searching && !searchError && music.searchResults.length === 0 && (
        <p className="syncplay-subtle-status" role="status">No songs found. Try another title or artist.</p>
      )}
      {music.searchResults.length > 0 && (
        <ul className="syncplay-search-results" aria-label="Apple Music search results">
          {music.searchResults.map((track) => (
            <li key={track.providerTrackId}>
              {track.artworkUrl
                ? <img src={track.artworkUrl} alt="" loading="lazy" />
                : <div className="syncplay-result-art" aria-hidden="true"><Headphones size={18} /></div>}
              <div className="syncplay-result-copy">
                <strong>{track.title}</strong>
                <small>{track.artist}{track.album ? ` · ${track.album}` : ''}</small>
              </div>
              <button
                type="button"
                className="syncplay-inline-action"
                disabled={busy || !track.canPlay}
                onClick={() => run(() => music.playTrack(track, [track]))}
              >
                Play here
              </button>
              {canEditQueue && (
                <button
                  type="button"
                  className="syncplay-inline-action"
                  aria-label={`Add ${track.title} to shared queue`}
                  disabled={busy || !track.canPlay || !track.durationMs}
                  onClick={() => run(() => syncPlay.changeQueue(session, {
                    action: 'add',
                    item: toQueueItem(track)
                  }))}
                >
                  Add
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {music.track && (
        <div className="syncplay-local-player" aria-label="Local Apple Music player">
          <div className="syncplay-track">
            {music.track.artworkUrl
              ? <img className="syncplay-track-art" src={music.track.artworkUrl} alt="" />
              : <div className="syncplay-track-art" aria-hidden="true"><Headphones size={21} /></div>}
            <div className="syncplay-track-copy">
              <strong>{music.track.title}</strong>
              <span>{music.track.artist} · {music.isPlaying ? 'Playing here' : 'Paused here'}</span>
            </div>
            <span className="syncplay-track-time">{formatTime(localPosition)} / {formatTime(music.durationMs)}</span>
          </div>
          {music.durationMs > 0 && (
            <input
              className="syncplay-seek"
              type="range"
              min="0"
              max={music.durationMs}
              step="1000"
              value={Math.min(localPosition, music.durationMs)}
              aria-label="Seek local playback"
              disabled={busy}
              onChange={(event) => setSeekPosition(Number(event.target.value))}
              onPointerUp={() => seekPosition !== null && seekTo(seekPosition)}
              onKeyUp={() => seekPosition !== null && seekTo(seekPosition)}
            />
          )}
          <div className="syncplay-controls" aria-label="Local playback controls">
            <button type="button" aria-label="Previous local track" disabled={busy || !music.hasPrevious} onClick={() => run(music.previous)}>
              <SkipBack size={17} />
            </button>
            <button
              type="button"
              aria-label={music.isPlaying ? 'Pause on this device' : 'Play on this device'}
              disabled={busy}
              onClick={() => run(music.isPlaying ? music.pause : music.play)}
            >
              {music.isPlaying ? <Pause size={18} /> : <Play size={18} />}
            </button>
            <button type="button" aria-label="Next local track" disabled={busy || !music.hasNext} onClick={() => run(music.next)}>
              <SkipForward size={17} />
            </button>
          </div>
          {music.error && <p className="syncplay-error" role="alert">{music.error}</p>}
        </div>
      )}

      {!session && (
        <div className="syncplay-panel-empty">
          <p>Invite {partner?.displayName ?? 'your conversation partner'} to share a queue. They must accept before joining.</p>
          <button
            type="button"
            className="button syncplay-primary"
            disabled={!connected || busy || !partner}
            onClick={() => run(() => syncPlay.invite(String(conversationId)))}
          >
            <Headphones size={16} /> Invite to SyncPlay
          </button>
        </div>
      )}

      {session?.status === 'invited' && (
        <div className="syncplay-panel-state">
          <span className="syncplay-status-pill"><span className="syncplay-status-dot" /> Invitation pending</span>
          <p>{isHost ? `Waiting for ${partner?.displayName ?? 'your partner'} to accept.` : 'Accept to join. Accepting will not start audio.'}</p>
          {isHost && (
            <button type="button" className="button syncplay-secondary" disabled={!connected || busy} onClick={() => run(() => syncPlay.cancel(session.sessionId))}>
              Cancel invitation
            </button>
          )}
        </div>
      )}

      {session?.status === 'active' && (
        <div className="syncplay-panel-state">
          <div className="syncplay-session-status">
            <span className="syncplay-status-pill"><span className="syncplay-status-dot" /> Shared queue active</span>
            <span className="syncplay-connection">{connected ? <Wifi size={14} /> : <WifiOff size={14} />}{connected ? 'Connected' : 'Reconnecting'}</span>
          </div>
          <p className="syncplay-subtle-status">Tracks and queue changes are shared. Use “Play here” to listen locally; playback is not synchronized.</p>
          {currentTrack && (
            <div className="syncplay-track">
              {currentTrack.artworkUrl
                ? <img className="syncplay-track-art" src={currentTrack.artworkUrl} alt="" />
                : <div className="syncplay-track-art" aria-hidden="true"><Headphones size={21} /></div>}
              <div className="syncplay-track-copy">
                <strong>{currentTrack.title}</strong>
                <span>{currentTrack.artist} · first in shared queue</span>
              </div>
            </div>
          )}
          {!session.queue?.length && <div className="syncplay-empty-queue">The shared queue is empty.</div>}
          {session.queue?.length > 0 && (
            <ol className="syncplay-queue" aria-label="Shared queue">
              {session.queue.map((item, index) => (
                <li key={item.itemId} aria-current={index === session.currentTrackIndex ? 'true' : undefined}>
                  <span>{index + 1}</span>
                  <div><strong>{item.title}</strong><small>{item.artist}</small></div>
                  <button
                    type="button"
                    className="syncplay-queue-remove"
                    disabled={busy || !music.authorized || music.subscriptionStatus !== 'subscribed' || item.providerId !== 'apple-music'}
                    onClick={() => run(() => music.playTrack(item, session.queue))}
                  >
                    Play here
                  </button>
                  <button
                    type="button"
                    className="syncplay-queue-remove"
                    aria-label={`Remove ${item.title} from shared queue`}
                    disabled={!canEditQueue || busy}
                    onClick={() => run(() => syncPlay.changeQueue(session, { action: 'remove', itemId: item.itemId }))}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ol>
          )}
          <div className="syncplay-participants">
            <span>You</span><span className="syncplay-participant-separator">·</span><span>{partner?.displayName ?? 'Partner'}</span>
          </div>
          <div className="syncplay-session-actions">
            {isHost ? (
              <button type="button" className="button syncplay-secondary" disabled={!connected || busy} onClick={() => run(() => syncPlay.end(session.sessionId))}>
                End session
              </button>
            ) : (
              <button type="button" className="button syncplay-secondary" disabled={!connected || busy} onClick={() => run(() => syncPlay.leave(session.sessionId))}>
                Leave session
              </button>
            )}
          </div>
        </div>
      )}

      {(actionError || syncPlay.error) && <p className="syncplay-error" role="alert">{actionError || syncPlay.error}</p>}
    </section>
  );
}
