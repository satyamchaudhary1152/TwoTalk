import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from './AuthContext';
import { api } from '../services/api';

const StudyContext = createContext(null);
const HEARTBEAT_SECONDS = Number(import.meta.env.VITE_STUDY_SESSION_HEARTBEAT_SECONDS) || 30;

export function StudyProvider({ children }) {
  const { user } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const heartbeatErrorShown = useRef(false);
  const requestVersion = useRef(0);
  const heartbeatInFlight = useRef(false);

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current;
    setError('');
    try {
      const current = await api.get('/study/me');
      if (version !== requestVersion.current) return current;
      setDashboard(current);
      setLoading(false);
      return current;
    } catch (requestError) {
      if (version !== requestVersion.current) throw requestError;
      setError(requestError.message);
      setLoading(false);
      throw requestError;
    }
  }, []);

  useEffect(() => {
    const version = ++requestVersion.current;
    setDashboard(null);
    setLoading(true);
    api.get('/study/me')
      .then((current) => {
        if (version === requestVersion.current) {
          setDashboard(current);
          setLoading(false);
        }
      })
      .catch((loadError) => {
        if (version === requestVersion.current) {
          setError(loadError.message);
          setLoading(false);
          toast.error(`Study data could not be loaded: ${loadError.message}`);
        }
      });
    return () => { requestVersion.current += 1; };
  }, [refresh, user._id]);

  const activeSessionId = dashboard?.currentSession?.status === 'active'
    ? dashboard.currentSession._id
    : null;

  useEffect(() => {
    if (!activeSessionId) return undefined;
    let active = true;
    const timer = setInterval(async () => {
      if (heartbeatInFlight.current) return;
      heartbeatInFlight.current = true;
      try {
        const { session } = await api.post(`/study/sessions/${activeSessionId}/heartbeat`, {});
        if (!active) return;
        heartbeatErrorShown.current = false;
        setDashboard((current) => current
          ? { ...current, currentSession: session }
          : current);
      } catch (heartbeatError) {
        if (!active) return;
        if (heartbeatError.status === 409 || heartbeatError.status === 404) {
          toast.error(heartbeatError.message);
          await refresh().catch((loadError) => toast.error(`Study data could not be refreshed: ${loadError.message}`));
          return;
        }
        if (!heartbeatErrorShown.current) {
          toast.error('Study session heartbeat failed. Reconnect to keep tracking time.');
          heartbeatErrorShown.current = true;
        }
      } finally {
        heartbeatInFlight.current = false;
      }
    }, HEARTBEAT_SECONDS * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [activeSessionId, refresh]);

  const setCurrentSession = useCallback((session) => {
    setDashboard((current) => ({
      ...(current ?? { profile: null, totals: { todaySeconds: 0, weekSeconds: 0, monthSeconds: 0 }, recentSessions: [] }),
      currentSession: session
    }));
  }, []);

  const startSession = useCallback(async ({ groupId, topic = '' } = {}) => {
    const { session } = await api.post('/study/sessions', {
      ...(groupId ? { groupId } : {}),
      topic
    });
    setCurrentSession(session);
    await refresh().catch((refreshError) => toast.error(`Session started, but study totals could not refresh: ${refreshError.message}`));
    return session;
  }, [refresh, setCurrentSession]);

  const updateSession = useCallback(async (sessionId, action) => {
    const { session } = await api.post(`/study/sessions/${sessionId}/${action}`, {});
    setCurrentSession(session);
    await refresh().catch((refreshError) => toast.error(`Session updated, but study totals could not refresh: ${refreshError.message}`));
    return session;
  }, [refresh, setCurrentSession]);

  const updateProfile = useCallback(async (changes) => {
    const { profile } = await api.patch('/study/me', changes);
    await refresh().catch((refreshError) => toast.error(`Preference saved, but study totals could not refresh: ${refreshError.message}`));
    return profile;
  }, [refresh]);

  const value = useMemo(() => ({
    dashboard,
    loading,
    error,
    refresh,
    startSession,
    pauseSession: (sessionId) => updateSession(sessionId, 'pause'),
    resumeSession: (sessionId) => updateSession(sessionId, 'resume'),
    stopSession: (sessionId) => updateSession(sessionId, 'stop'),
    updateProfile
  }), [dashboard, error, loading, refresh, startSession, updateProfile, updateSession]);

  return <StudyContext.Provider value={value}>{children}</StudyContext.Provider>;
}

export function useStudySession() {
  const value = useContext(StudyContext);
  if (!value) throw new Error('useStudySession must be used within StudyProvider.');
  return value;
}
