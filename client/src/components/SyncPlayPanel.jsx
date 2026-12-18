import { useEffect, useState } from 'react';
import {
  Headphones, Pause, Play, SkipBack, SkipForward, Wifi, WifiOff, X
} from 'lucide-react';
import { musicProviderAdapter } from '../utils/musicProviderAdapter';

function formatTime(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function SyncPlayPanel({ conversationId, partner, userId, connected, syncPlay, onClose }) {
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [seekPosition, setSeekPosition] = useState(null);
  const [clockNow, setClockNow] = useState(Date.now);
  const session = syncPlay.findForConversation(conversationId);
  const isHost = session?.hostId === String(userId);
  const currentTrack = session?.queue?.[session.currentTrackIndex] ?? null;
  const playbackReady = Boolean(musicProviderAdapter.capabilities.playback && session?.providerPlaybackAvailable);
  const visiblePosition = seekPosition ?? (session ? syncPlay.positionAt(session, clockNow) : 0);

  useEffect(() => {
    setSeekPosition(null);
  }, [session?.sequence]);

  useEffect(() => {
    if (session?.playback.state !== 'playing') return undefined;
    const intervalId = setInterval(() => setClockNow(Date.now()), 500);
    return () => clearInterval(intervalId);
  }, [session?.sessionId, session?.playback.state, session?.playback.anchorAt]);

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

  return (
    <section className="syncplay-panel" aria-label="TwoTalk SyncPlay">
      <header className="syncplay-panel-header">
        <div className="syncplay-panel-title">
          <span className="syncplay-panel-icon"><Headphones size={18} /></span>
          <div>
            <strong>Listen together</strong>
            <span>TwoTalk SyncPlay</span>
          </div>
        </div>
        <button type="button" className="icon-button" aria-label="Close SyncPlay" onClick={onClose}>
          <X size={17} />
        </button>
      </header>

      {!session && (
        <div className="syncplay-panel-empty">
          <p>Invite {partner?.displayName ?? 'your conversation partner'} to a private listening session.</p>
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
          <p>{isHost ? `Waiting for ${partner?.displayName ?? 'your partner'} to accept.` : 'Accept the invitation to join. Playback will not start automatically.'}</p>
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
            <span className="syncplay-status-pill"><span className="syncplay-status-dot" /> Session active</span>
            <span className="syncplay-connection">{connected ? <Wifi size={14} /> : <WifiOff size={14} />}{connected ? 'Connected' : 'Reconnecting'}</span>
          </div>
          {currentTrack ? (
            <div className="syncplay-track">
              <div className="syncplay-track-art" aria-hidden="true"><Headphones size={23} /></div>
              <div className="syncplay-track-copy">
                <strong>{currentTrack.title}</strong>
                <span>{currentTrack.artist}</span>
              </div>
              <span className="syncplay-track-time">{formatTime(visiblePosition)} / {formatTime(currentTrack.durationMs)}</span>
            </div>
          ) : (
            <div className="syncplay-empty-queue">The shared queue is empty.</div>
          )}
          <p className="syncplay-provider-notice">
            Licensed provider playback is not configured. No audio is playing; playback and queue controls will be available after provider authorization is integrated.
          </p>
          {currentTrack && <input
            className="syncplay-seek"
            type="range"
            min="0"
            max={currentTrack.durationMs}
            step="1000"
            value={Math.min(visiblePosition, currentTrack.durationMs)}
            aria-label="Shared playback position"
            disabled={!playbackReady || busy}
            onChange={(event) => setSeekPosition(Number(event.target.value))}
            onPointerUp={() => {
              if (seekPosition !== null) run(() => syncPlay.command(session, 'seek', seekPosition));
            }}
            onKeyUp={() => {
              if (seekPosition !== null) run(() => syncPlay.command(session, 'seek', seekPosition));
            }}
          />}
          <div className="syncplay-controls" aria-label="Playback controls unavailable until a provider is integrated" title="Playback is pending licensed provider integration.">
            <button type="button" aria-label="Previous track" disabled={!playbackReady || busy} onClick={() => run(() => syncPlay.command(session, 'previous'))}><SkipBack size={17} /></button>
            <button
              type="button"
              aria-label={session.playback.state === 'playing' ? 'Pause' : 'Play'}
              disabled={!playbackReady || busy}
              onClick={() => run(() => syncPlay.command(session, session.playback.state === 'playing' ? 'pause' : 'play'))}
            >
              {session.playback.state === 'playing' ? <Pause size={18} /> : <Play size={18} />}
            </button>
            <button type="button" aria-label="Next track" disabled={!playbackReady || busy} onClick={() => run(() => syncPlay.command(session, 'next'))}><SkipForward size={17} /></button>
          </div>
          {session.queue?.length > 0 && (
            <ol className="syncplay-queue" aria-label="Shared queue">
              {session.queue.map((item, index) => (
                <li key={item.itemId} aria-current={index === session.currentTrackIndex ? 'true' : undefined}>
                  <span>{index + 1}</span><div><strong>{item.title}</strong><small>{item.artist}</small></div>
                  {index === session.currentTrackIndex && <span className="syncplay-selected-label">Selected</span>}
                  <button
                    type="button"
                    className="syncplay-queue-remove"
                    aria-label={`Remove ${item.title} from shared queue`}
                    disabled={!playbackReady || busy}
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
