import { useEffect, useRef, useState } from 'react';
import { Bell, Check, ImagePlus, LogOut, Palette, X } from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from './Avatar';
import ProfilePhotoViewer from './ProfilePhotoViewer';
import { api } from '../services/api';
import { THEMES } from '../utils/themes';
import {
  disableDevicePushNotifications,
  getPushDeviceId,
  registerDevicePushSubscription,
  supportsPushNotifications
} from '../utils/pushNotifications';

export default function SettingsDialog({ user, onClose, onUserUpdated, theme, onThemeChange, onLogout }) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [photoViewerOpen, setPhotoViewerOpen] = useState(false);
  const [notificationState, setNotificationState] = useState('checking');
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationMessage, setNotificationMessage] = useState('');
  const [pushConfig, setPushConfig] = useState(null);
  const picker = useRef(null);

  useEffect(() => {
    let active = true;
    async function loadNotificationState() {
      if (!supportsPushNotifications()) {
        setNotificationState('unsupported');
        return;
      }
      try {
        const deviceId = getPushDeviceId();
        const config = await api.get(`/push/config?deviceId=${encodeURIComponent(deviceId)}`);
        if (!active) return;
        setPushConfig(config);
        setNotificationState(Notification.permission === 'denied'
          ? 'denied'
          : config.enabled ? 'enabled' : 'disabled');
      } catch {
        if (!active) return;
        setNotificationState('error');
        setNotificationMessage('Notification settings could not be loaded. Please try again.');
      }
    }
    loadNotificationState();
    return () => { active = false; };
  }, []);

  async function saveProfile(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const { user: updated } = await api.patch('/users/me', { displayName: displayName.trim() });
      onUserUpdated(updated);
      toast.success('Profile updated');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  }

  async function changePhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Choose an image file.');
      return;
    }
    setUploading(true);
    try {
      const { image } = await api.upload('/uploads/image', file);
      const { user: updated } = await api.patch('/users/me', { profilePicture: image.url });
      onUserUpdated(updated);
      toast.success('Profile photo updated');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  }

  async function enableNotifications() {
    setNotificationBusy(true);
    setNotificationMessage('');
    try {
      const result = await registerDevicePushSubscription({
        userId: user._id,
        requestPermission: true,
        knownConfig: pushConfig
      });
      setPushConfig(result.config ?? null);
      if (result.status === 'unsupported') {
        setNotificationState('unsupported');
        return;
      }
      if (result.status === 'unconfigured') {
        setNotificationState('unconfigured');
        setNotificationMessage('Background notifications are not configured on this server yet.');
        return;
      }
      if (result.status === 'denied') {
        setNotificationState('denied');
        setNotificationMessage('Notifications are blocked. Allow them for TwoTalk in your browser or device settings.');
        return;
      }
      if (result.status === 'permission-required') {
        setNotificationState('disabled');
        setNotificationMessage('Enable notification permission in your browser to continue.');
        return;
      }
      setNotificationState('enabled');
      toast.success('Background notifications enabled on this device');
    } catch (error) {
      setNotificationState('error');
      setNotificationMessage(error.message || 'Notifications could not be enabled.');
    } finally {
      setNotificationBusy(false);
    }
  }

  async function disableNotifications() {
    setNotificationBusy(true);
    setNotificationMessage('');
    try {
      await disableDevicePushNotifications({ userId: user._id });
      setNotificationState('disabled');
      toast.success('Notifications disabled on this device');
    } catch (error) {
      setNotificationMessage(error.message || 'Notifications could not be disabled.');
    } finally {
      setNotificationBusy(false);
    }
  }

  const notificationEnabled = notificationState === 'enabled'
    || (notificationState === 'denied' && pushConfig?.enabled);
  const showNotificationToggle = pushConfig?.configured
    && (notificationState === 'enabled' || notificationState === 'disabled' || notificationEnabled);

  return (
    <>
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="settings-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="dialog-heading">
          <div><span className="eyebrow">YOUR SPACE</span><h2 id="settings-title">Settings</h2></div>
          <button className="icon-button quiet" aria-label="Close settings" onClick={onClose}><X size={20} /></button>
        </div>
        <form onSubmit={saveProfile}>
          <div className="profile-edit">
            <button type="button" className="profile-edit-avatar profile-avatar-button" aria-label="View your profile photo" onClick={() => setPhotoViewerOpen(true)}>
              <Avatar user={user} size="xl" />
            </button>
            <div className="profile-edit-copy"><strong>Your profile</strong><span>Manage your profile photo</span></div>
            <button type="button" className="photo-button" onClick={() => picker.current?.click()} disabled={uploading} aria-label="Change profile photo">
              <ImagePlus size={17} />{uploading ? 'Uploading…' : 'Photo'}
            </button>
            <input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={changePhoto} />
          </div>
          <label className="field-label" htmlFor="display-name">Display name</label>
          <input id="display-name" className="text-field" value={displayName} maxLength={60} onChange={(event) => setDisplayName(event.target.value)} />
          <button className="button save-profile" disabled={saving || !displayName.trim()} type="submit">{saving ? 'Saving…' : <><Check size={16} /> Save changes</>}</button>
        </form>

        <div className="settings-divider" />
        <section className="theme-settings" aria-labelledby="theme-heading">
          <div className="theme-settings-heading">
            <span className="settings-icon"><Palette size={18} /></span>
            <span className="settings-copy"><strong id="theme-heading">Set the mood</strong><small>Pick a color story for your chat</small></span>
          </div>
          <div className="theme-options" role="radiogroup" aria-labelledby="theme-heading">
            {THEMES.map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={theme === option.id}
                className={`theme-option ${theme === option.id ? 'theme-option-selected' : ''}`}
                onClick={() => onThemeChange(option.id)}
              >
                <span className={`theme-preview theme-preview-${option.id}`} aria-hidden="true" />
                <span className="theme-option-copy"><strong>{option.name}</strong><small>{option.description}</small></span>
                {theme === option.id && <Check size={16} className="theme-option-check" />}
              </button>
            ))}
          </div>
        </section>
        <div className="settings-row notification-settings-row">
          <span className="settings-icon"><Bell size={18} /></span>
          <span className="settings-copy">
            <strong>Background notifications</strong>
            <small>
              {notificationState === 'checking' && 'Checking this device…'}
              {notificationState === 'enabled' && 'Enabled on this device'}
              {notificationState === 'disabled' && (pushConfig?.configured ? 'Off on this device' : 'Not configured by the server')}
              {notificationState === 'denied' && 'Blocked in browser or device settings'}
              {notificationState === 'unsupported' && 'Not supported by this browser'}
              {notificationState === 'unconfigured' && 'Not configured by the server'}
              {notificationState === 'error' && 'Unable to update notification settings'}
            </small>
          </span>
          {showNotificationToggle && (
            <button
              type="button"
              className="notification-toggle"
              onClick={notificationEnabled ? disableNotifications : enableNotifications}
              disabled={notificationBusy || notificationState === 'checking'}
            >
              {notificationBusy ? 'Working…' : notificationEnabled ? 'Disable' : 'Enable'}
            </button>
          )}
        </div>
        {(('Notification' in window && Notification.permission === 'denied') || notificationMessage) && (
          <p className="notification-help" role="status">
            {notificationMessage || 'Change the notification permission for TwoTalk in your browser or device settings.'}
          </p>
        )}
        {notificationState === 'enabled' && (
          <p className="notification-help">The device uses its standard notification sound and vibration settings where supported.</p>
        )}
        <button className="settings-row settings-action logout-row" onClick={onLogout}>
          <span className="settings-icon"><LogOut size={18} /></span>
          <span className="settings-copy"><strong>Sign out</strong><small>Leave this device</small></span>
          <span className="row-chevron">›</span>
        </button>
        <p className="settings-footnote">TwoTalk is a private conversation, not end-to-end encrypted.</p>
      </section>
    </div>
    {photoViewerOpen && <ProfilePhotoViewer user={user} onClose={() => setPhotoViewerOpen(false)} />}
    </>
  );
}
