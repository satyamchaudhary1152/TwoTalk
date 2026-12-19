import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { musicProviderAdapter } from '../utils/musicProviderAdapter';
import {
  applyProviderDriftCorrection,
  estimateSyncPlayPosition,
  synchronizeProviderPlayback
} from '../utils/syncPlayClock';
import { api } from '../services/api';

const ackTimeoutMs = 10_000;

function commandId() {
  return crypto.randomUUID();
}

export default function useSyncPlay(socket, connected, userId) {
  const [sessions, setSessions] = useState([]);
  const [error, setError] = useState('');
  const sessionsRef = useRef(sessions);
  const serverOffsetMsRef = useRef(0);
  const clockSynchronizedRef = useRef(false);
  const providerStateRef = useRef(new Map());
  sessionsRef.current = sessions;

  const upsertSession = useCallback((session) => {
    if (!session?.sessionId) return;
    setSessions((current) => {
      const index = current.findIndex((item) => item.sessionId === session.sessionId);
      if (index < 0) return [session, ...current].slice(0, 20);
      if (current[index].sequence > session.sequence) return current;
      const next = [...current];
      next[index] = session;
      return next;
    });
  }, []);

  const reconcileSession = useCallback((session, receivedAtMs = Date.now(), nowMs = Date.now()) => {
    upsertSession(session);
    const previous = providerStateRef.current.get(session.sessionId);
    if (!clockSynchronizedRef.current
      || !musicProviderAdapter.capabilities.playback
      || !musicProviderAdapter.capabilities.sharedPlayback
      || !session.providerPlaybackAvailable
      || session.status !== 'active') return;
    if (previous && previous.sequence > session.sequence) return;
    const currentTrack = session.queue?.[session.currentTrackIndex];
    const trackKey = currentTrack ? `${currentTrack.providerId}:${currentTrack.providerTrackId}` : '';
    const stateChanged = !previous
      || previous.trackKey !== trackKey
      || previous.playbackState !== session.playback.state
      || previous.anchorAt !== session.playback.anchorAt
      || session.playback.state === 'paused' && previous.positionMs !== session.playback.positionMs;
    providerStateRef.current.set(session.sessionId, {
      sequence: session.sequence,
      trackKey,
      playbackState: session.playback.state,
      anchorAt: session.playback.anchorAt,
      positionMs: session.playback.positionMs
    });
    const operation = stateChanged
      ? synchronizeProviderPlayback(musicProviderAdapter, session, nowMs, serverOffsetMsRef.current)
      : applyProviderDriftCorrection(
        musicProviderAdapter,
        session,
        receivedAtMs,
        nowMs,
        serverOffsetMsRef.current
      );
    operation.catch((correctionError) => {
      if (providerStateRef.current.get(session.sessionId)?.sequence === session.sequence) {
        providerStateRef.current.delete(session.sessionId);
      }
      console.error('Unable to reconcile SyncPlay playback state:', correctionError);
    });
  }, [upsertSession]);

  const send = useCallback((event, payload) => new Promise((resolve, reject) => {
    if (!socket?.connected) {
      reject(new Error('Reconnect before using SyncPlay.'));
      return;
    }
    socket.timeout(ackTimeoutMs).emit(event, payload, (timeoutError, response) => {
      if (timeoutError) {
        reject(new Error('SyncPlay request timed out. Please try again.'));
        return;
      }
      if (!response?.ok) {
        if (response?.session) upsertSession(response.session);
        const requestError = new Error(response?.error ?? 'SyncPlay request failed.');
        requestError.code = response?.code;
        reject(requestError);
        return;
      }
      setError('');
      if (response.session) upsertSession(response.session);
      if (response.sessions) response.sessions.forEach(upsertSession);
      resolve(response.session ?? response.sessions ?? null);
    });
  }), [socket, upsertSession]);

  useEffect(() => {
    if (!socket) return undefined;
    const handleSession = (session) => reconcileSession(session);
    socket.on('syncplay:state', handleSession);
    socket.on('syncplay:invitation', handleSession);
    return () => {
      socket.off('syncplay:state', handleSession);
      socket.off('syncplay:invitation', handleSession);
    };
  }, [reconcileSession, socket]);

  useEffect(() => {
    let active = true;
    api.get('/syncplay/sessions').then(({ sessions: recovered = [] }) => {
      if (!active) return;
      recovered.forEach(upsertSession);
      setError('');
    }).catch((requestError) => {
      if (active) setError(requestError.message);
    });
    return () => { active = false; };
  }, [upsertSession]);

  useEffect(() => {
    if (!socket) return undefined;
    if (!connected) {
      clockSynchronizedRef.current = false;
      providerStateRef.current.clear();
      return undefined;
    }
    let active = true;
    const resynchronize = () => {
      const clientSentAt = Date.now();
      socket.timeout(ackTimeoutMs).emit('syncplay:resync', { clientSentAt }, (timeoutError, response) => {
        if (!active) return;
        if (timeoutError || !response?.ok) {
          setError(response?.error ?? 'Unable to restore SyncPlay sessions.');
          return;
        }
        const clientReceivedAt = Date.now();
        const serverTime = Date.parse(response.serverTime);
        if (Number.isFinite(serverTime)) {
          serverOffsetMsRef.current = serverTime - ((clientSentAt + clientReceivedAt) / 2);
          clockSynchronizedRef.current = true;
        }
        setError('');
        (response.sessions ?? []).forEach((session) => reconcileSession(session, clientReceivedAt, clientReceivedAt));
        setSessions((current) => {
          const recovered = response.sessions ?? [];
          const terminal = current.filter((session) => !['active', 'invited'].includes(session.status));
          return [...recovered, ...terminal].slice(0, 20);
        });
      });
    };
    resynchronize();
    const intervalId = setInterval(resynchronize, 10_000);
    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [connected, reconcileSession, socket]);

  const positionAt = useCallback((session, nowMs = Date.now()) => (
    estimateSyncPlayPosition(session, nowMs, nowMs, serverOffsetMsRef.current)
  ), []);

  const invite = useCallback((conversationId) => send('syncplay:invite', {
    conversationId,
    requestId: commandId()
  }), [send]);
  const accept = useCallback((sessionId) => send('syncplay:accept', { sessionId }), [send]);
  const decline = useCallback((sessionId) => send('syncplay:decline', { sessionId }), [send]);
  const cancel = useCallback((sessionId) => send('syncplay:cancel', { sessionId }), [send]);
  const leave = useCallback((sessionId) => send('syncplay:leave', { sessionId }), [send]);
  const end = useCallback((sessionId) => send('syncplay:end', { sessionId }), [send]);

  const command = useCallback((session, action, positionMs) => send('syncplay:command', {
    sessionId: session.sessionId,
    commandId: commandId(),
    expectedSequence: session.sequence,
    action,
    ...(positionMs === undefined ? {} : { positionMs })
  }), [send]);

  const changeQueue = useCallback((session, change) => send('syncplay:queue', {
    sessionId: session.sessionId,
    commandId: commandId(),
    expectedSequence: session.sequence,
    ...change
  }), [send]);

  return useMemo(() => ({
    sessions,
    error,
    invite,
    accept,
    decline,
    cancel,
    leave,
    end,
    command,
    changeQueue,
    positionAt,
    findForConversation(conversationId) {
      return sessionsRef.current.find((session) => (
        session.conversationId === String(conversationId)
        && ['invited', 'active'].includes(session.status)
      )) ?? null;
    },
    get incomingInvitations() {
      return sessions.filter((session) => (
        session.status === 'invited' && session.inviteeId === String(userId)
      ));
    }
  }), [accept, cancel, changeQueue, command, decline, end, error, invite, leave, sessions, userId]);
}
