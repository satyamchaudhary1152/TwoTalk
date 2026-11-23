import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { api } from '../services/api';
import {
  dismissPushOnboarding,
  getPushDeviceId,
  hasLocalPushSubscription,
  isPushOnboardingDismissed,
  isPushOnboardingOptedOut,
  registerDevicePushSubscription,
  supportsPushNotifications
} from '../utils/pushNotifications';
import { getNotificationOnboardingAction } from '../utils/notificationOnboarding';

export default function NotificationOnboarding({ userId }) {
  const [state, setState] = useState('checking');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [pushConfig, setPushConfig] = useState(null);

  useEffect(() => {
    let active = true;
    let checking = false;
    async function checkNotificationStatus() {
      if (checking) return;
      checking = true;
      try {
        const supported = supportsPushNotifications();
        if (!supported) {
          setState('hidden');
          return;
        }
        const deviceId = getPushDeviceId();
        const optedOut = isPushOnboardingOptedOut(userId, deviceId);
        const dismissed = isPushOnboardingDismissed(userId, deviceId);
        const hasLocalSubscription = await hasLocalPushSubscription();
        const config = await api.get(`/push/config?deviceId=${encodeURIComponent(deviceId)}`);
        if (!active) return;
        setPushConfig(config);
        const action = getNotificationOnboardingAction({
          supported,
          configured: config.configured,
          permission: Notification.permission,
          subscribed: config.enabled && hasLocalSubscription,
          dismissed,
          optedOut
        });
        if (action === 'register') {
          const result = await registerDevicePushSubscription({ userId, knownConfig: config });
          if (!active) return;
          if (result.status === 'enabled' || result.status === 'unconfigured' || result.status === 'unsupported') {
            setState('hidden');
          } else if (result.status === 'denied') {
            setState(dismissed ? 'hidden' : 'guidance');
          } else {
            setState(dismissed ? 'hidden' : 'prompt');
          }
          return;
        }
        setState(action);
      } catch (error) {
        if (!active) return;
        setMessage(error.message || 'Notification setup could not be checked.');
        setState('error');
      } finally {
        checking = false;
      }
    }
    const refreshWhenActive = () => {
      if (document.visibilityState === 'visible') void checkNotificationStatus();
    };
    checkNotificationStatus();
    window.addEventListener('focus', refreshWhenActive);
    document.addEventListener('visibilitychange', refreshWhenActive);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshWhenActive);
      document.removeEventListener('visibilitychange', refreshWhenActive);
    };
  }, [userId]);

  async function enableNotifications() {
    setBusy(true);
    setMessage('');
    setState('registering');
    try {
      const result = await registerDevicePushSubscription({
        userId,
        requestPermission: true,
        knownConfig: pushConfig
      });
      if (result.status === 'enabled') {
        setState('hidden');
      } else if (result.status === 'denied') {
        setState('guidance');
      } else if (result.status === 'unsupported' || result.status === 'unconfigured') {
        setState('hidden');
      } else {
        setState('prompt');
      }
    } catch (error) {
      setMessage(error.message || 'Notifications could not be enabled.');
      setState('error');
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    try {
      dismissPushOnboarding(userId);
      setState('hidden');
    } catch {
      setMessage('Your choice could not be saved on this device.');
      setState('error');
    }
  }

  if (!['prompt', 'guidance', 'error', 'registering'].includes(state)) return null;

  return (
    <aside className="notification-onboarding" role="region" aria-labelledby="notification-onboarding-title">
      <div className="notification-onboarding-card">
        <div className="notification-onboarding-heading">
          <span className="settings-icon"><Bell size={18} /></span>
          <h2 id="notification-onboarding-title">
            {state === 'guidance' ? 'Notifications are blocked' : 'Get messages when TwoTalk is closed'}
          </h2>
        </div>
        <p>
          {state === 'guidance'
            ? 'Allow notifications for TwoTalk in your browser or device site settings. We will not ask again until you change that permission.'
            : state === 'error'
              ? message
              : state === 'registering'
                ? 'Setting up notifications for this device…'
                : 'Enable notifications to hear about new messages while the app is in the background or closed.'}
        </p>
        <div className="notification-onboarding-actions">
          {(state === 'prompt' || state === 'error' || state === 'registering') && (
            <button type="button" className="button notification-enable-button" onClick={enableNotifications} disabled={busy}>
              {busy ? 'Enabling…' : state === 'error' ? 'Try again' : 'Enable Notifications'}
            </button>
          )}
          <button type="button" className="notification-dismiss-button" onClick={dismiss}>
            Not now
          </button>
        </div>
      </div>
    </aside>
  );
}
