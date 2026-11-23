import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import { disableDevicePushNotifications, unsubscribeLocalPush } from '../utils/pushNotifications';
import toast from 'react-hot-toast';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api.get('/auth/me')
      .then(({ user: currentUser }) => { if (active) setUser(currentUser); })
      .catch((error) => {
        if (!active) return;
        if (error.status === 401) setUser(null);
        else toast.error(error.message);
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => setUser(null);
    window.addEventListener('twotalk:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('twotalk:unauthorized', handleUnauthorized);
  }, []);

  const login = useCallback(async (identifier, password) => {
    const result = await api.post('/auth/login', { identifier, password });
    setUser(result.user);
  }, []);

  const register = useCallback(async (registration) => {
    const result = await api.post('/auth/register', registration);
    setUser(result.user);
  }, []);

  const logout = useCallback(async () => {
    try {
      await disableDevicePushNotifications({ userId: user?._id, rememberOptOut: false });
    } catch {
      await unsubscribeLocalPush().catch(() => {});
      toast.error('Notifications for this device could not be fully disabled.');
    }
    try { await api.post('/auth/logout', {}); }
    finally { setUser(null); }
  }, [user?._id]);

  const value = useMemo(() => ({
    user, setUser, loading, login, register, logout
  }), [user, loading, login, register, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider.');
  return value;
}
