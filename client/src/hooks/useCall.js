import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { api } from '../services/api';

const requestTimeoutMs = 10_000;

function mediaErrorMessage(error, type) {
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
    return `Allow ${type === 'video' ? 'camera and microphone' : 'microphone'} access in your browser to start the call.`;
  }
  if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
    return `No ${type === 'video' ? 'camera or microphone' : 'microphone'} was found on this device.`;
  }
  if (error?.name === 'NotReadableError' || error?.name === 'TrackStartError') {
    return 'Your microphone or camera is already being used by another app.';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Calling needs a secure connection (HTTPS, or localhost during development).';
  }
  return error?.message || 'Your microphone or camera could not be started.';
}

function requestMedia(type) {
  if (typeof window !== 'undefined' && !window.RTCPeerConnection) {
    return Promise.reject(new Error('This browser does not support WebRTC calls.'));
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return Promise.reject(new Error('Calling needs a secure connection (HTTPS, or localhost during development).'));
  }
  return navigator.mediaDevices.getUserMedia({
    audio: true,
    video: type === 'video' ? {
      facingMode: { ideal: 'user' },
      width: { ideal: 1280 },
      height: { ideal: 720 }
    } : false
  });
}

function signalWithAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    if (!socket?.connected) {
      reject(new Error('Signaling connection is offline.'));
      return;
    }
    socket.timeout(requestTimeoutMs).emit(event, payload, (timeoutError, response) => {
      if (timeoutError) reject(new Error('The call signaling request timed out.'));
      else if (!response?.ok) reject(new Error(response?.error ?? 'The call request was rejected.'));
      else resolve(response);
    });
  });
}

export default function useCall(socket, partner) {
  const [call, setCallState] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [muted, setMuted] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(true);
  const [cameras, setCameras] = useState([]);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const callRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteStreamRef = useRef(null);
  const peerRef = useRef(null);
  const iceServersRef = useRef([]);
  const pendingCandidatesRef = useRef([]);
  const disconnectTimerRef = useRef(null);
  const dismissTimerRef = useRef(null);
  const durationTimerRef = useRef(null);

  const refreshCameras = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setCameras(devices.filter((device) => device.kind === 'videoinput'));
    } catch (error) {
      toast.error(`Unable to list available cameras: ${error.message}`);
    }
  }, []);

  const updateCall = useCallback((nextCall) => {
    callRef.current = nextCall;
    setCallState(nextCall);
  }, []);

  useEffect(() => {
    const current = callRef.current;
    if (!current?.partner?._id || current.partner._id !== partner?._id) return;
    updateCall({ ...current, partner });
  }, [partner, updateCall]);

  const releaseMedia = useCallback(() => {
    clearTimeout(disconnectTimerRef.current);
    disconnectTimerRef.current = null;
    peerRef.current?.close();
    peerRef.current = null;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    remoteStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    pendingCandidatesRef.current = [];
    setLocalStream(null);
    setRemoteStream(null);
    setCameras([]);
    setMuted(false);
    setCameraEnabled(true);
    setDurationSeconds(0);
  }, []);

  const endLocally = useCallback(({ status = 'ended', reason = 'user-ended', notifyPeer = false, error = '' } = {}) => {
    const current = callRef.current;
    if (!current || current.status === 'ended' || current.status === 'error') return;
    if (notifyPeer && current.callId && socket?.connected) {
      socket.emit('call:end', { callId: current.callId, reason });
    }
    clearTimeout(dismissTimerRef.current);
    clearInterval(durationTimerRef.current);
    releaseMedia();
    const ended = { ...current, status: error ? 'error' : 'ended', endReason: reason, endStatus: status, error };
    updateCall(ended);
    if (!error) {
      dismissTimerRef.current = setTimeout(() => {
        if (callRef.current === ended) updateCall(null);
      }, 4500);
    }
  }, [releaseMedia, socket, updateCall]);

  const closeCall = useCallback(() => {
    const current = callRef.current;
    if (!current) return;
    if (current.status === 'ringing' && current.direction === 'incoming' && current.callId) {
      socket?.emit('call:decline', { callId: current.callId });
      endLocally({ status: 'cancelled', reason: 'declined' });
    } else {
      endLocally({ status: 'cancelled', reason: 'cancelled', notifyPeer: Boolean(current.callId) });
    }
  }, [endLocally, socket]);

  const createPeerConnection = useCallback((stream, iceServers) => {
    const peer = new RTCPeerConnection({ iceServers });
    peerRef.current = peer;
    const received = new MediaStream();
    remoteStreamRef.current = received;
    setRemoteStream(received);

    for (const track of stream.getTracks()) peer.addTrack(track, stream);
    peer.ontrack = (event) => {
      if (peerRef.current !== peer) return;
      for (const track of event.streams[0]?.getTracks() ?? [event.track]) {
        if (!received.getTracks().some((existing) => existing.id === track.id)) received.addTrack(track);
      }
      setRemoteStream(new MediaStream(received.getTracks()));
      remoteStreamRef.current = new MediaStream(received.getTracks());
    };
    peer.onicecandidate = (event) => {
      const current = callRef.current;
      if (peerRef.current !== peer || !event.candidate || !current?.callId || !socket?.connected) return;
      socket.emit('call:ice-candidate', {
        callId: current.callId,
        candidate: event.candidate.toJSON()
      });
    };
    peer.onconnectionstatechange = () => {
      if (peerRef.current !== peer) return;
      if (peer.connectionState === 'connected') {
        clearTimeout(disconnectTimerRef.current);
        disconnectTimerRef.current = null;
        const current = callRef.current;
        if (!current?.callId || current.status === 'ended') return;
        if (current.status !== 'connected') {
          updateCall({ ...current, status: 'connected', connectedAt: Date.now() });
          socket?.emit('call:connected', { callId: current.callId });
        }
      } else if (peer.connectionState === 'failed') {
        endLocally({ status: 'failed', reason: 'connection-lost', notifyPeer: true });
        toast.error('The call could not connect. Check your network and TURN configuration.');
      } else if (peer.connectionState === 'disconnected') {
        clearTimeout(disconnectTimerRef.current);
        disconnectTimerRef.current = setTimeout(() => {
          if (peerRef.current === peer && peer.connectionState === 'disconnected') {
            endLocally({ status: 'failed', reason: 'connection-lost', notifyPeer: true });
          }
        }, 12_000);
      }
    };
    return peer;
  }, [endLocally, socket, updateCall]);

  const flushCandidates = useCallback(async (peer) => {
    const candidates = pendingCandidatesRef.current.splice(0);
    for (const candidate of candidates) await peer.addIceCandidate(new RTCIceCandidate(candidate));
  }, []);

  const startCall = useCallback(async (type) => {
    if (!socket?.connected) {
      toast.error('Reconnect before starting a call.');
      return;
    }
    if (callRef.current) return;
    const requestId = crypto.randomUUID();
    updateCall({ requestId, type, direction: 'outgoing', partner, status: 'preparing' });
    let stream;
    try {
      stream = await requestMedia(type);
      if (callRef.current?.requestId !== requestId || callRef.current.status !== 'preparing') {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      localStreamRef.current = stream;
      setLocalStream(stream);
      const iceConfig = await api.get('/calls/ice-servers');
      if (callRef.current?.requestId !== requestId || callRef.current.status !== 'preparing') return;
      await refreshCameras();
      if (callRef.current?.requestId !== requestId || callRef.current.status !== 'preparing') return;
      iceServersRef.current = iceConfig.iceServers;
      createPeerConnection(stream, iceServersRef.current);

      socket.timeout(requestTimeoutMs).emit('call:initiate', { requestId, type }, (timeoutError, response) => {
        const current = callRef.current;
        if (current?.requestId !== requestId || ['ended', 'error'].includes(current.status)) {
          if (response?.callId) socket.emit('call:end', { callId: response.callId, reason: 'cancelled' });
          return;
        }
        if (timeoutError || !response?.ok) {
          endLocally({
            status: 'failed',
            reason: response?.reason ?? 'connection-lost',
            error: response?.reason === 'offline' ? `${partner?.displayName ?? 'They'} are offline right now.` : ''
          });
          if (!response?.reason) toast.error('Could not reach the other person. Try again.');
          return;
        }
        const status = ['connecting', 'connected'].includes(current.status) ? current.status : 'ringing';
        const nextCall = { ...current, callId: response.callId, status };
        updateCall(nextCall);
      });
    } catch (error) {
      const current = callRef.current;
      if (current?.requestId !== requestId) return;
      stream?.getTracks().forEach((track) => track.stop());
      releaseMedia();
      endLocally({ status: 'failed', reason: 'media-error', error: mediaErrorMessage(error, type) });
    }
  }, [createPeerConnection, endLocally, partner, refreshCameras, releaseMedia, socket, updateCall]);

  const acceptCall = useCallback(async () => {
    const incoming = callRef.current;
    if (!incoming?.callId || incoming.direction !== 'incoming' || incoming.status !== 'ringing') return;
    updateCall({ ...incoming, status: 'preparing' });
    let stream;
    try {
      stream = await requestMedia(incoming.type);
      const current = callRef.current;
      if (current?.callId !== incoming.callId || current.status !== 'preparing') {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      localStreamRef.current = stream;
      setLocalStream(stream);
      const iceConfig = await api.get('/calls/ice-servers');
      if (callRef.current?.callId !== incoming.callId || callRef.current.status !== 'preparing') return;
      await refreshCameras();
      if (callRef.current?.callId !== incoming.callId || callRef.current.status !== 'preparing') return;
      iceServersRef.current = iceConfig.iceServers;
      createPeerConnection(stream, iceServersRef.current);
      await signalWithAck(socket, 'call:accept', { callId: incoming.callId });
      const latest = callRef.current;
      if (latest?.callId === incoming.callId && latest.status === 'preparing') {
        updateCall({ ...latest, status: 'connecting' });
      }
    } catch (error) {
      socket?.emit('call:decline', { callId: incoming.callId });
      stream?.getTracks().forEach((track) => track.stop());
      releaseMedia();
      endLocally({ status: 'failed', reason: 'media-error', error: mediaErrorMessage(error, incoming.type) });
    }
  }, [createPeerConnection, endLocally, refreshCameras, releaseMedia, socket, updateCall]);

  const declineCall = useCallback(() => {
    const incoming = callRef.current;
    if (!incoming?.callId || incoming.direction !== 'incoming') return;
    socket?.emit('call:decline', { callId: incoming.callId });
    endLocally({ status: 'cancelled', reason: 'declined' });
  }, [endLocally, socket]);

  const toggleMicrophone = useCallback(() => {
    const nextMuted = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !nextMuted; });
    setMuted(nextMuted);
  }, [muted]);

  const toggleCamera = useCallback(() => {
    const nextEnabled = !cameraEnabled;
    localStreamRef.current?.getVideoTracks().forEach((track) => { track.enabled = nextEnabled; });
    setCameraEnabled(nextEnabled);
  }, [cameraEnabled]);

  const switchCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    const currentVideo = stream?.getVideoTracks()[0];
    if (!currentVideo || !navigator.mediaDevices?.getUserMedia) return;
    let nextStream;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (localStreamRef.current !== stream || currentVideo.readyState === 'ended') return;
      const videoInputs = devices.filter((device) => device.kind === 'videoinput');
      setCameras(videoInputs);
      const currentDevice = currentVideo.getSettings().deviceId;
      const currentIndex = videoInputs.findIndex((device) => device.deviceId === currentDevice);
      const nextDevice = videoInputs.length > 1 ? videoInputs[(currentIndex + 1 + videoInputs.length) % videoInputs.length] : null;
      const facingMode = currentVideo.getSettings().facingMode === 'environment' ? 'user' : 'environment';
      nextStream = await navigator.mediaDevices.getUserMedia({
        video: nextDevice ? { deviceId: { exact: nextDevice.deviceId } } : { facingMode: { ideal: facingMode } },
        audio: false
      });
      if (localStreamRef.current !== stream || currentVideo.readyState === 'ended') {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }
      const nextVideo = nextStream.getVideoTracks()[0];
      if (!nextVideo) throw new Error('The selected camera could not be started.');
      nextVideo.enabled = currentVideo.enabled;
      const sender = peerRef.current?.getSenders().find((item) => item.track?.kind === 'video');
      if (sender) await sender.replaceTrack(nextVideo);
      currentVideo.stop();
      const combined = new MediaStream([...stream.getAudioTracks(), nextVideo]);
      localStreamRef.current = combined;
      setLocalStream(combined);
    } catch (error) {
      nextStream?.getTracks().forEach((track) => track.stop());
      toast.error(mediaErrorMessage(error, 'video'));
    }
  }, []);

  const dismissCall = useCallback(() => {
    clearTimeout(dismissTimerRef.current);
    clearInterval(durationTimerRef.current);
    releaseMedia();
    updateCall(null);
  }, [releaseMedia, updateCall]);

  useEffect(() => {
    if (!socket) return undefined;

    const onIncoming = (incoming) => {
      const current = callRef.current;
      if (current && current.status !== 'ended' && current.status !== 'error') {
        socket.emit('call:decline', { callId: incoming.callId });
        return;
      }
      clearTimeout(dismissTimerRef.current);
      updateCall({
        callId: incoming.callId,
        type: incoming.type,
        direction: 'incoming',
        status: 'ringing',
        partner: incoming.caller,
        createdAt: incoming.createdAt
      });
      if (document.visibilityState === 'hidden' && 'Notification' in window && Notification.permission === 'granted') {
        new Notification(`${incoming.caller.displayName} is calling`, {
          body: `${incoming.type === 'video' ? 'Video' : 'Audio'} call`,
          icon: incoming.caller.profilePicture || '/icons/icon-192.svg',
          tag: incoming.callId
        });
      }
    };

    const onAccept = async ({ callId }) => {
      const current = callRef.current;
      if (!current || current.direction !== 'outgoing' || (current.callId && current.callId !== callId)) return;
      updateCall({ ...current, callId, status: 'connecting' });
      const peer = peerRef.current;
      if (!peer) {
        endLocally({ status: 'failed', reason: 'connection-lost', notifyPeer: true, error: 'The call connection could not be prepared.' });
        return;
      }
      try {
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        await signalWithAck(socket, 'call:offer', {
          callId,
          description: { type: peer.localDescription.type, sdp: peer.localDescription.sdp }
        });
      } catch (error) {
        endLocally({ status: 'failed', reason: 'connection-lost', notifyPeer: true });
        toast.error(error.message);
      }
    };

    const onOffer = async ({ callId, description }) => {
      const current = callRef.current;
      const peer = peerRef.current;
      if (!peer || current?.callId !== callId || current.direction !== 'incoming') return;
      try {
        await peer.setRemoteDescription(new RTCSessionDescription(description));
        await flushCandidates(peer);
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        await signalWithAck(socket, 'call:answer', {
          callId,
          description: { type: peer.localDescription.type, sdp: peer.localDescription.sdp }
        });
      } catch (error) {
        endLocally({ status: 'failed', reason: 'connection-lost', notifyPeer: true });
        toast.error(error.message);
      }
    };

    const onAnswer = async ({ callId, description }) => {
      const current = callRef.current;
      const peer = peerRef.current;
      if (!peer || current?.callId !== callId || current.direction !== 'outgoing') return;
      try {
        await peer.setRemoteDescription(new RTCSessionDescription(description));
        await flushCandidates(peer);
      } catch (error) {
        endLocally({ status: 'failed', reason: 'connection-lost', notifyPeer: true });
        toast.error(error.message);
      }
    };

    const onCandidate = async ({ callId, candidate }) => {
      const peer = peerRef.current;
      if (!peer || callRef.current?.callId !== callId) return;
      try {
        if (peer.remoteDescription) await peer.addIceCandidate(new RTCIceCandidate(candidate));
        else pendingCandidatesRef.current.push(candidate);
      } catch (error) {
        endLocally({ status: 'failed', reason: 'connection-lost', notifyPeer: true });
        toast.error(`Unable to establish a call route: ${error.message}`);
      }
    };

    const onBusy = ({ requestId, reason }) => {
      if (callRef.current?.requestId !== requestId) return;
      const message = reason === 'offline'
        ? `${partner?.displayName ?? 'They'} are offline right now.`
        : `${partner?.displayName ?? 'They'} are already on a call.`;
      endLocally({ status: reason, reason, error: message });
    };

    const onEnd = ({ callId, status, reason }) => {
      const current = callRef.current;
      if (!current || (current.callId && current.callId !== callId)) return;
      endLocally({ status, reason, notifyPeer: false });
    };

    const onConnected = ({ callId, connectedAt }) => {
      const current = callRef.current;
      if (current?.callId !== callId || ['ended', 'error'].includes(current.status)) return;
      updateCall({ ...current, status: 'connected', connectedAt });
    };
    const onSocketDisconnect = () => {
      if (callRef.current && !['ended', 'error'].includes(callRef.current.status)) {
        endLocally({
          status: 'failed',
          reason: 'connection-lost',
          error: 'The signaling connection was lost. Start a new call when you reconnect.'
        });
      }
    };

    socket.on('call:incoming', onIncoming);
    socket.on('call:accept', onAccept);
    socket.on('call:offer', onOffer);
    socket.on('call:answer', onAnswer);
    socket.on('call:ice-candidate', onCandidate);
    socket.on('call:busy', onBusy);
    socket.on('call:end', onEnd);
    socket.on('call:timeout', onEnd);
    socket.on('call:connected', onConnected);
    socket.on('disconnect', onSocketDisconnect);
    return () => {
      socket.off('call:incoming', onIncoming);
      socket.off('call:accept', onAccept);
      socket.off('call:offer', onOffer);
      socket.off('call:answer', onAnswer);
      socket.off('call:ice-candidate', onCandidate);
      socket.off('call:busy', onBusy);
      socket.off('call:end', onEnd);
      socket.off('call:timeout', onEnd);
      socket.off('call:connected', onConnected);
      socket.off('disconnect', onSocketDisconnect);
    };
  }, [endLocally, flushCandidates, partner?.displayName, socket, updateCall]);

  useEffect(() => {
    if (call?.status !== 'connected' || !call.connectedAt) return undefined;
    const updateDuration = () => setDurationSeconds(Math.max(0, Math.floor((Date.now() - call.connectedAt) / 1000)));
    updateDuration();
    durationTimerRef.current = setInterval(updateDuration, 1000);
    return () => clearInterval(durationTimerRef.current);
  }, [call?.connectedAt, call?.status]);

  useEffect(() => {
    if (call?.direction !== 'incoming' || call.status !== 'ringing') return undefined;
    let audioContext;
    let ringInterval;
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (Context) {
        audioContext = new Context();
        const ring = () => {
          if (audioContext.state !== 'running') return;
          const oscillator = audioContext.createOscillator();
          const volume = audioContext.createGain();
          oscillator.frequency.value = 660;
          volume.gain.value = 0.035;
          oscillator.connect(volume);
          volume.connect(audioContext.destination);
          oscillator.start();
          oscillator.stop(audioContext.currentTime + 0.18);
        };
        void audioContext.resume().then(ring).catch(() => {});
        ringInterval = setInterval(ring, 2600);
      }
    } catch {
      // The incoming call screen remains usable when the browser blocks audio playback.
    }
    return () => {
      clearInterval(ringInterval);
      if (audioContext && audioContext.state !== 'closed') void audioContext.close();
    };
  }, [call?.callId, call?.direction, call?.status]);

  useEffect(() => () => {
    clearTimeout(dismissTimerRef.current);
    clearInterval(durationTimerRef.current);
    callRef.current = null;
    releaseMedia();
  }, [releaseMedia]);

  return {
    call,
    localStream,
    remoteStream,
    muted,
    cameraEnabled,
    cameras,
    durationSeconds,
    startCall,
    acceptCall,
    declineCall,
    closeCall,
    dismissCall,
    toggleMicrophone,
    toggleCamera,
    switchCamera
  };
}
