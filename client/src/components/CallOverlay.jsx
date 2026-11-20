import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight, Camera, CameraOff, Check, Mic, MicOff, Phone,
  PhoneOff, X
} from 'lucide-react';
import Avatar from './Avatar';

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
  const remaining = (seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remaining}`;
}

function callTitle(call, durationSeconds) {
  if (call.status === 'error') return 'A little hiccup';
  if (call.status === 'ended') {
    if (call.endReason === 'timeout' || call.endStatus === 'missed') return `Missed ${call.type} call`;
    if (call.endReason === 'declined' || call.endStatus === 'declined') return 'Call declined';
    if (call.endStatus === 'busy' || call.endReason === 'busy') return 'They’re on another call';
    if (call.endStatus === 'unavailable' || call.endReason === 'offline') return 'They’re away right now';
    if (call.endReason === 'connection-timeout') return 'Could not connect';
    if (call.endReason === 'connection-lost' || call.endReason === 'peer-disconnected') return 'Call disconnected';
    if (call.connectedAt) return `Call ended · ${formatDuration(durationSeconds)}`;
    return 'Call ended';
  }
  if (call.status === 'connected') return formatDuration(durationSeconds);
  if (call.status === 'ringing') return call.direction === 'incoming'
    ? `Incoming ${call.type} call`
    : 'Calling…';
  if (call.status === 'preparing') return call.direction === 'incoming' ? 'Getting ready…' : 'Getting things ready…';
  return 'Connecting…';
}

export default function CallOverlay({
  call,
  localStream,
  remoteStream,
  muted,
  cameraEnabled,
  cameras,
  durationSeconds,
  onAccept,
  onDecline,
  onEnd,
  onDismiss,
  onToggleMicrophone,
  onToggleCamera,
  onSwitchCamera
}) {
  const remoteVideoRef = useRef(null);
  const localVideoRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const incoming = call.direction === 'incoming' && call.status === 'ringing';
  const terminal = call.status === 'ended' || call.status === 'error';
  const videoStage = call.type === 'video' && Boolean(localStream || remoteStream);
  const person = call.partner;

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
      remoteVideoRef.current.play().then(() => setPlaybackBlocked(false)).catch(() => setPlaybackBlocked(true));
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream;
      remoteAudioRef.current.play().then(() => setPlaybackBlocked(false)).catch(() => setPlaybackBlocked(true));
    }
  }, [remoteStream]);

  useEffect(() => {
    if (!localVideoRef.current) return;
    localVideoRef.current.srcObject = localStream;
    localVideoRef.current.play().catch(() => {});
  }, [localStream]);

  return (
    <div className={`call-overlay ${videoStage ? 'call-overlay-video' : ''}`} role="dialog" aria-modal="true" aria-label={`${call.type} call`} aria-live="polite">
      {videoStage ? (
        <div className="video-call-stage">
          {remoteStream
            ? <video ref={remoteVideoRef} className="remote-video" autoPlay playsInline />
            : <div className="remote-video-placeholder"><Avatar user={person} size="xl" /><span>{callTitle(call, durationSeconds)}</span></div>}
          {localStream && <div className="local-video-wrap">
            <video ref={localVideoRef} className="local-video" autoPlay muted playsInline />
            {!cameraEnabled && <span className="camera-off-overlay"><CameraOff size={17} /> Camera off</span>}
          </div>}
          <div className="video-call-top">
            <div className="video-person"><Avatar user={person} size="xs" /><span>{person?.displayName ?? 'Your person'}</span><i /></div>
            <span className="video-call-duration">{callTitle(call, durationSeconds)}</span>
          </div>
          <div className="call-controls video-call-controls">
            {playbackBlocked && <button className="play-audio-button" onClick={() => {
              const media = remoteVideoRef.current ?? remoteAudioRef.current;
              media?.play().then(() => setPlaybackBlocked(false)).catch(() => setPlaybackBlocked(true));
            }}>Tap to enable sound</button>}
            {localStream && <button className={`call-control ${muted ? 'call-control-muted' : ''}`} onClick={onToggleMicrophone} aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}>
              {muted ? <MicOff /> : <Mic />}
              <span>{muted ? 'Unmute' : 'Mute'}</span>
            </button>}
            {localStream && <button className={`call-control ${!cameraEnabled ? 'call-control-muted' : ''}`} onClick={onToggleCamera} aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}>
              {cameraEnabled ? <Camera /> : <CameraOff />}
              <span>{cameraEnabled ? 'Camera' : 'Camera off'}</span>
            </button>}
            {localStream && cameras.length > 1 && <button className="call-control" onClick={onSwitchCamera} aria-label="Switch camera">
              <ArrowLeftRight /><span>Flip</span>
            </button>}
            {incoming
              ? <button className="call-control call-control-decline" onClick={onDecline} aria-label="Decline call"><PhoneOff /><span>Decline</span></button>
              : <button className="call-control call-control-end" onClick={terminal ? onDismiss : onEnd} aria-label={terminal ? 'Close call' : 'End call'}>{terminal ? <X /> : <PhoneOff />}<span>{terminal ? 'Close' : 'End'}</span></button>}
            {incoming && <button className="call-control call-control-accept" onClick={onAccept} aria-label="Accept call"><Phone /><span>Accept</span></button>}
          </div>
        </div>
      ) : (
        <section className={`audio-call-card ${call.status === 'connected' ? 'audio-call-connected' : ''}`}>
          <button className="call-dismiss" aria-label="Close call window" onClick={terminal ? onDismiss : onEnd}><X size={18} /></button>
          <div className="call-avatar-wrap">
            <span className={`call-avatar-halo ${call.status === 'ringing' ? 'is-ringing' : ''}`} />
            <Avatar user={person} size="xl" />
            {call.status === 'connected' && <span className="call-live-dot" />}
          </div>
          <span className="eyebrow">{call.type === 'video' ? 'VIDEO CALL' : 'A LITTLE CATCH-UP'}</span>
          <h2>{person?.displayName ?? 'Your person'}</h2>
          <p className={`call-status-copy ${call.status === 'error' ? 'call-error-copy' : ''}`}>{call.error || callTitle(call, durationSeconds)}</p>
          <audio ref={remoteAudioRef} autoPlay />
          <div className="call-controls">
            {localStream && !terminal && <button className={`call-control ${muted ? 'call-control-muted' : ''}`} onClick={onToggleMicrophone} aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}>
              {muted ? <MicOff /> : <Mic />}<span>{muted ? 'Unmute' : 'Mute'}</span>
            </button>}
            {incoming ? (
              <>
                <button className="call-control call-control-decline" onClick={onDecline} aria-label="Decline call"><PhoneOff /><span>Decline</span></button>
                <button className="call-control call-control-accept" onClick={onAccept} aria-label="Accept call"><Check /><span>Answer</span></button>
              </>
            ) : (
              <button className={`call-control ${terminal ? 'call-control-muted' : 'call-control-end'}`} onClick={terminal ? onDismiss : onEnd} aria-label={terminal ? 'Close call' : 'End call'}>
                {terminal ? <X /> : <PhoneOff />}<span>{terminal ? 'Close' : call.status === 'connected' ? 'End call' : 'Cancel call'}</span>
              </button>
            )}
          </div>
          <span className="call-private-note"><span /> PRIVATE CALL · NOT RECORDED</span>
        </section>
      )}
    </div>
  );
}
