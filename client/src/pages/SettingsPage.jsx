import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import {
  ArrowLeft, Bell, Check, ChevronRight, CircleHelp, Copy, Database, ExternalLink,
  FileText, HardDrive, Headphones, ImagePlus, Info, KeyRound, LockKeyhole, LogOut,
  Mail, MessageCircle, Music, Palette, Pause, Phone, Play, Search, Shield,
  SkipBack, SkipForward, Trash2, UserRound, UserRoundX, Wifi
} from 'lucide-react';
import toast from 'react-hot-toast';
import appPackage from '../../package.json';
import Avatar from '../components/Avatar';
import ConfirmDialog from '../components/ConfirmDialog';
import ProfilePhotoViewer from '../components/ProfilePhotoViewer';
import { useAuth } from '../context/AuthContext';
import { useAuthenticatedApp } from '../context/AuthenticatedAppContext';
import { api } from '../services/api';
import { THEMES } from '../utils/themes';
import {
  disableDevicePushNotifications,
  getPushDeviceId,
  registerDevicePushSubscription,
  supportsPushNotifications
} from '../utils/pushNotifications';

const SETTINGS_CATEGORIES = [
  { id: 'account', title: 'Account', description: 'Your profile and sign-in details', icon: UserRound, keywords: 'profile username photo display name password' },
  { id: 'privacy', title: 'Privacy', description: 'Understand what is visible to others', icon: LockKeyhole, keywords: 'phone discovery visibility last seen online profile photo about contacts read receipts' },
  { id: 'notifications', title: 'Notifications', description: 'Background alerts for this device', icon: Bell, keywords: 'messages calls sound vibration push' },
  { id: 'appearance', title: 'Appearance', description: 'Choose a theme for your space', icon: Palette, keywords: 'light dark color font chat' },
  { id: 'chats', title: 'Chats', description: 'Your conversation features and defaults', icon: MessageCircle, keywords: 'messages media history replies edits' },
  { id: 'music-syncplay', title: 'Music & SyncPlay', description: 'A preview of listening together', icon: Headphones, keywords: 'music playback sync listen' },
  { id: 'security', title: 'Security', description: 'Sign out and account protection', icon: Shield, keywords: 'sessions security sign out' },
  { id: 'storage-data', title: 'Storage & Data', description: 'Storage controls and media preferences', icon: Database, keywords: 'storage cache media network' },
  { id: 'help-support', title: 'Help & Support', description: 'Support options and feedback', icon: CircleHelp, keywords: 'help feedback contact support' },
  { id: 'about', title: 'About TwoTalk', description: 'Application information', icon: Info, keywords: 'version credits app' }
];

function SettingsRow({ icon: Icon, title, description, trailing }) {
  return (
    <div className="settings-info-row">
      <span className="settings-info-icon"><Icon size={19} aria-hidden="true" /></span>
      <span className="settings-info-copy"><strong>{title}</strong><small>{description}</small></span>
      {trailing}
    </div>
  );
}

function ProfileSettings({ user, onUserUpdated }) {
  const [displayName, setDisplayName] = useState(user.displayName ?? '');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [photoViewerOpen, setPhotoViewerOpen] = useState(false);
  const picker = useRef(null);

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

  return (
    <>
      <form className="settings-panel settings-account-panel" onSubmit={saveProfile}>
        <div className="settings-panel-heading">
          <div><span className="settings-kicker">PROFILE</span><h2>Your profile</h2></div>
          <span className="settings-panel-icon"><UserRound size={20} /></span>
        </div>
        <div className="settings-profile-editor">
          <button type="button" className="settings-large-avatar profile-avatar-button" aria-label="View your profile photo" onClick={() => setPhotoViewerOpen(true)}>
            <Avatar user={user} size="xl" />
          </button>
          <div className="settings-profile-copy">
            <strong>{user.displayName}</strong>
            <span>{user.username ? `@${user.username}` : 'Your TwoTalk profile'}</span>
          </div>
          <button type="button" className="settings-secondary-button" onClick={() => picker.current?.click()} disabled={uploading}>
            <ImagePlus size={17} />{uploading ? 'Uploading…' : 'Change photo'}
          </button>
          <input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={changePhoto} />
        </div>
        <label className="settings-field-label" htmlFor="settings-display-name">Display name</label>
        <input id="settings-display-name" className="settings-field" value={displayName} maxLength={60} onChange={(event) => setDisplayName(event.target.value)} />
        <p className="settings-field-note">This is the name shown to people you connect with.</p>
        <button className="settings-primary-button" disabled={saving || !displayName.trim()} type="submit">
          {saving ? 'Saving…' : <><Check size={17} /> Save changes</>}
        </button>
      </form>
      <div className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">ACCOUNT DETAILS</span><h2>Sign-in information</h2></div></div>
        <SettingsRow icon={UserRound} title="Username" description={user.username ? `@${user.username}` : 'Not available'} />
        <SettingsRow icon={LockKeyhole} title="Phone number" description="Registered on this account. It is kept private and is not shown in profile responses." />
      </div>
      {photoViewerOpen && <ProfilePhotoViewer user={user} onClose={() => setPhotoViewerOpen(false)} />}
    </>
  );
}

function PasswordChangeForm() {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);

  async function changePassword(event) {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error('The new passwords do not match.');
      return;
    }
    if (newPassword.length < 12) {
      toast.error('Use at least 12 characters for your new password.');
      return;
    }
    setSaving(true);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password changed. Other sessions were signed out.');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="settings-panel settings-password-form" onSubmit={changePassword}>
      <div className="settings-panel-heading">
        <div><span className="settings-kicker">SIGN-IN PROTECTION</span><h2>Change password</h2><p>Confirm your current password first. Other signed-in sessions will be revoked.</p></div>
        <span className="settings-panel-icon"><KeyRound size={20} /></span>
      </div>
      <label className="settings-field-label" htmlFor="settings-current-password">Current password</label>
      <input id="settings-current-password" className="settings-field" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required maxLength={200} />
      <label className="settings-field-label" htmlFor="settings-new-password">New password</label>
      <input id="settings-new-password" className="settings-field" type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required minLength={12} maxLength={200} />
      <label className="settings-field-label" htmlFor="settings-confirm-password">Confirm new password</label>
      <input id="settings-confirm-password" className="settings-field" type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required minLength={12} maxLength={200} />
      <button className="settings-primary-button" type="submit" disabled={saving || !currentPassword || !newPassword || !confirmPassword}>
        {saving ? 'Changing…' : <><KeyRound size={17} /> Change password</>}
      </button>
    </form>
  );
}

function AppearanceSettings({ theme, onThemeChange }) {
  return (
    <div className="settings-panel">
      <div className="settings-panel-heading"><div><span className="settings-kicker">YOUR COLOR STORY</span><h2>Choose a theme</h2><p>Theme preferences are saved on this device.</p></div></div>
      <div className="settings-theme-grid" role="radiogroup" aria-label="Color theme">
        {THEMES.map((option) => (
          <button key={option.id} type="button" role="radio" aria-checked={theme === option.id} className={`settings-theme-option ${theme === option.id ? 'is-selected' : ''}`} onClick={() => onThemeChange(option.id)}>
            <span className={`theme-preview theme-preview-${option.id}`} aria-hidden="true" />
            <span><strong>{option.name}</strong><small>{option.description}</small></span>
            {theme === option.id && <Check size={18} />}
          </button>
        ))}
      </div>
      <div className="settings-note"><Palette size={18} /><p>Light, Midnight, Lavender, and Rose keep their own contrast and message colors.</p></div>
    </div>
  );
}

function NotificationSettings({ userId }) {
  const [notificationState, setNotificationState] = useState('checking');
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [notificationMessage, setNotificationMessage] = useState('');
  const [pushConfig, setPushConfig] = useState(null);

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

  async function enableNotifications() {
    setNotificationBusy(true);
    setNotificationMessage('');
    try {
      const result = await registerDevicePushSubscription({
        userId,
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
      await disableDevicePushNotifications({ userId });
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
    <div className="settings-panel">
      <div className="settings-panel-heading"><div><span className="settings-kicker">THIS DEVICE</span><h2>Background notifications</h2><p>Control whether TwoTalk can notify you while it is closed.</p></div><span className="settings-panel-icon"><Bell size={20} /></span></div>
      <div className="settings-notification-card">
        <SettingsRow
          icon={Bell}
          title="Message and call alerts"
          description={{
            checking: 'Checking this device…',
            enabled: 'Enabled on this device',
            disabled: pushConfig?.configured ? 'Off on this device' : 'Not configured by the server',
            denied: 'Blocked in browser or device settings',
            unsupported: 'Not supported by this browser',
            unconfigured: 'Not configured by the server',
            error: 'Unable to update notification settings'
          }[notificationState]}
          trailing={showNotificationToggle && (
            <button type="button" className="settings-secondary-button" onClick={notificationEnabled ? disableNotifications : enableNotifications} disabled={notificationBusy || notificationState === 'checking'}>
              {notificationBusy ? 'Working…' : notificationEnabled ? 'Disable' : 'Enable'}
            </button>
          )}
        />
      </div>
      {(('Notification' in window && Notification.permission === 'denied') || notificationMessage) && (
        <p className="settings-inline-status" role="status">{notificationMessage || 'Change the notification permission for TwoTalk in your browser or device settings.'}</p>
      )}
      {notificationState === 'enabled' && <p className="settings-inline-status">The device uses its standard notification sound and vibration settings where supported.</p>}
      <div className="settings-note"><Info size={18} /><p>Sound and vibration follow your browser and Android notification preferences; TwoTalk does not add separate controls for them.</p></div>
    </div>
  );
}

function BlockedUsersSettings() {
  const [blockedUsers, setBlockedUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    setLoading(true);
    setError('');

    api.get('/blocked-users')
      .then(({ blockedUsers: users }) => {
        if (active) {
          setBlockedUsers(users ?? []);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err.message || 'Could not load blocked users.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [reloadKey]);

  async function unblockUser(userId) {
    if (busyId) return;

    setBusyId(userId);

    try {
      await api.delete(`/blocked-users/${userId}`);

      setBlockedUsers((current) =>
        current.filter(
          (item) => item.blockedUserId?._id !== userId
        )
      );

      toast.success('User unblocked successfully');
    } catch (err) {
      toast.error(err.message || 'Could not unblock user.');
    } finally {
      setBusyId('');
    }
  }

  return (
    <div className="settings-panel">
      <div className="settings-panel-heading">
        <div>
          <span className="settings-kicker">BLOCKED ACCOUNTS</span>
          <h2>Blocked users</h2>
          <p>Manage the accounts you have blocked.</p>
        </div>

        <span className="settings-panel-icon">
          <UserRoundX size={20} />
        </span>
      </div>

      {loading ? (
        <p className="settings-inline-status" role="status">
          Loading blocked users…
        </p>
      ) : error ? (
        <>
          <p className="settings-inline-status" role="alert">
            {error}
          </p>

          <button
            type="button"
            className="settings-secondary-button"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Try again
          </button>
        </>
      ) : blockedUsers.length === 0 ? (
        <div className="settings-note">
          <Shield size={18} />
          <p>You have not blocked anyone.</p>
        </div>
      ) : (
        <div className="settings-privacy-list">
          {blockedUsers.map((item) => {
            const blockedUser = item.blockedUserId;

            if (!blockedUser?._id) return null;

            return (
              <div
                key={item._id}
                className="settings-info-row"
              >
                <Avatar user={blockedUser} size="md" />

                <span className="settings-info-copy">
                  <strong>
                    {blockedUser.displayName || blockedUser.username}
                  </strong>

                  <small>
                    @{blockedUser.username}
                  </small>
                </span>

                <button
                  type="button"
                  className="settings-secondary-button"
                  disabled={Boolean(busyId)}
                  onClick={() => unblockUser(blockedUser._id)}
                >
                  {busyId === blockedUser._id
                    ? 'Unblocking…'
                    : 'Unblock'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <p className="settings-field-note">
        Unblocking an account allows communication again,
        unless the other person has also blocked you.
      </p>
    </div>
  );
}

function PrivacySettings() {
  const {
    setChatPreferences,
    setChatPreferencesRevision
  } = useAuthenticatedApp();
  const [preferences, setPreferences] = useState(null);
  const [loading, setLoading] = useState(true);
  const [savingField, setSavingField] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get('/preferences/me')
      .then(({ preferences: saved }) => {
        if (active) {
          setPreferences(saved);
          setChatPreferences(saved.chat);
          setChatPreferencesRevision(saved.revision ?? 1);
        }
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || 'Privacy settings could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [reloadKey]);

  async function savePreference(field, value) {
    if (!preferences || savingField) return;
    setSavingField(field);
    setError('');
    setStatus('');
    try {
      const { preferences: updated } = await api.patch('/preferences/me', {
        privacy: { [field]: value },
        revision: preferences.revision
      });
      setPreferences(updated);
      setChatPreferences(updated.chat);
      setChatPreferencesRevision(updated.revision ?? 1);
      setStatus('Privacy preference saved.');
    } catch (saveError) {
      try {
        const { preferences: latest } = await api.get('/preferences/me');
        setPreferences(latest);
        setChatPreferences(latest.chat);
        setChatPreferencesRevision(latest.revision ?? 1);
        if (saveError.status === 409) {
          setError('These settings changed in another session. The latest values are loaded; please reapply your change.');
        } else {
          setError(saveError.message || 'Privacy preference could not be saved.');
        }
      } catch (reloadError) {
        setError(`${saveError.message} The latest settings could not be reloaded: ${reloadError.message}`);
      }
    } finally {
      setSavingField('');
    }
  }

  const visibilityOptions = (
    <>
      <option value="everyone">Everyone</option>
      <option value="contacts">Contacts (not available yet)</option>
      <option value="nobody">Nobody</option>
    </>
  );
  const privacy = preferences?.privacy;
  const discoveryValue = privacy?.phoneDiscovery === 'existing_behavior'
    ? 'everyone'
    : privacy?.phoneDiscovery;

  return (
    <div className="settings-panel">
      <div className="settings-panel-heading">
        <div><span className="settings-kicker">YOUR PRIVACY</span><h2>Visibility and receipts</h2><p>These preferences are saved to your TwoTalk account.</p></div>
        <span className="settings-panel-icon"><LockKeyhole size={20} /></span>
      </div>
      {error && <p className="settings-inline-status" role="alert">{error}</p>}
      {status && <p className="settings-inline-status" role="status">{status}</p>}
      {loading ? (
        <p className="settings-inline-status" role="status">Loading privacy settings…</p>
      ) : !preferences ? (
        <button type="button" className="settings-secondary-button" onClick={() => setReloadKey((key) => key + 1)}>
          Try again
        </button>
      ) : (
        <div className="settings-privacy-list" aria-busy={Boolean(savingField)}>
          <label className="settings-privacy-row" htmlFor="privacy-phone-visibility">
            <span><strong>Phone number visibility</strong><small>Phone numbers are not included in profile responses. This preference is kept separate from phone discovery.</small></span>
            <select id="privacy-phone-visibility" className="settings-field" value={privacy.phoneVisibility} disabled={Boolean(savingField)} onChange={(event) => savePreference('phoneVisibility', event.target.value)}>
              {visibilityOptions}
            </select>
          </label>
          <label className="settings-privacy-row" htmlFor="privacy-phone-discovery">
            <span><strong>Phone number discovery</strong><small>Controls whether other users can find your account by exact phone number. Existing behavior is preserved until you choose a different option.</small></span>
            <select id="privacy-phone-discovery" className="settings-field" value={discoveryValue} disabled={Boolean(savingField)} onChange={(event) => savePreference('phoneDiscovery', event.target.value)}>
              {visibilityOptions}
            </select>
          </label>
          <label className="settings-privacy-row" htmlFor="privacy-last-seen">
            <span><strong>Last seen</strong><small>Controls whether your last active time appears to other users.</small></span>
            <select id="privacy-last-seen" className="settings-field" value={privacy.lastSeenVisibility} disabled={Boolean(savingField)} onChange={(event) => savePreference('lastSeenVisibility', event.target.value)}>
              {visibilityOptions}
            </select>
          </label>
          <label className="settings-privacy-row" htmlFor="privacy-online">
            <span><strong>Online status</strong><small>Controls whether other users can see when you are online.</small></span>
            <select id="privacy-online" className="settings-field" value={privacy.onlineVisibility} disabled={Boolean(savingField)} onChange={(event) => savePreference('onlineVisibility', event.target.value)}>
              {visibilityOptions}
            </select>
          </label>
          <label className="settings-privacy-row" htmlFor="privacy-profile-photo">
            <span><strong>Profile photo</strong><small>Controls whether your profile photo appears in search and conversation details.</small></span>
            <select id="privacy-profile-photo" className="settings-field" value={privacy.profilePhotoVisibility} disabled={Boolean(savingField)} onChange={(event) => savePreference('profilePhotoVisibility', event.target.value)}>
              {visibilityOptions}
            </select>
          </label>
          <label className="settings-privacy-row" htmlFor="privacy-about">
            <span><strong>About</strong><small>Controls any About value returned by profile APIs. TwoTalk does not currently have an About profile field.</small></span>
            <select id="privacy-about" className="settings-field" value={privacy.aboutVisibility} disabled={Boolean(savingField)} onChange={(event) => savePreference('aboutVisibility', event.target.value)}>
              {visibilityOptions}
            </select>
          </label>
          <label className="settings-privacy-row settings-privacy-checkbox" htmlFor="privacy-read-receipts">
            <span><strong>Read receipts</strong><small>When off, your messages' read status is withheld from the other person. Delivery receipts and your unread count continue to work.</small></span>
            <input id="privacy-read-receipts" type="checkbox" checked={privacy.readReceipts} disabled={Boolean(savingField)} onChange={(event) => savePreference('readReceipts', event.target.checked)} />
          </label>
          <p className="settings-field-note">Contacts-based visibility fails closed: until verified contact relationships exist, choosing Contacts hides that information from everyone except you. Phone discovery through Contacts is likewise unavailable until then.</p>
          {savingField && <p className="settings-inline-status" role="status">Saving privacy preference…</p>}
        </div>
      )}
    </div>
  );
}

function ChatsSettings() {
  const {
    chatPreferences,
    setChatPreferences,
    chatPreferencesRevision,
    setChatPreferencesRevision,
    chatPreferencesLoaded
  } = useAuthenticatedApp();
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const wallpaperPicker = useRef(null);
  const savingRef = useRef(false);
  const [wallpaperDraft, setWallpaperDraft] = useState(chatPreferences.wallpaper);

  useEffect(() => {
    setWallpaperDraft(chatPreferences.wallpaper);
  }, [chatPreferences.wallpaper]);

  const patterns = [
    { id: 'dots', label: 'Soft dots', preview: 'radial-gradient(circle, rgba(103,88,145,.18) 1px, transparent 1.5px)' },
    { id: 'waves', label: 'Quiet waves', preview: 'repeating-radial-gradient(circle at 0 0, transparent 0, transparent 18px, rgba(103,88,145,.12) 19px, transparent 20px)' },
    { id: 'petals', label: 'Lavender petals', preview: 'radial-gradient(ellipse at 20% 30%, rgba(167,139,250,.18) 0 12%, transparent 13%), radial-gradient(ellipse at 80% 70%, rgba(244,114,182,.12) 0 12%, transparent 13%)' }
  ];
  const colors = [
    { value: '#f7f5fb', label: 'Cloud' },
    { value: '#eef7f3', label: 'Mint' },
    { value: '#edf3fb', label: 'Sky' },
    { value: '#fff3ee', label: 'Peach' },
    { value: '#f3efff', label: 'Lavender' }
  ];

  async function saveChat(patch) {
    if (!chatPreferencesLoaded || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const { preferences } = await api.patch('/preferences/me', {
        chat: patch,
        revision: chatPreferencesRevision
      });
      setChatPreferences(preferences.chat);
      setChatPreferencesRevision(preferences.revision);
    } catch (error) {
      try {
        const { preferences: latest } = await api.get('/preferences/me');
        setChatPreferences(latest.chat);
        setChatPreferencesRevision(latest.revision ?? 1);
        if (error.status === 409) toast.error('Settings changed in another session. The latest values are loaded.');
        else toast.error(error.message);
      } catch {
        toast.error(error.message);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function selectWallpaper(wallpaper) {
    setWallpaperDraft(wallpaper);
  }

  async function applyWallpaper() {
    await saveChat({ wallpaper: wallpaperDraft });
  }

  async function resetWallpaper() {
    const wallpaper = { type: 'default', value: '', customImageUrl: '' };
    setWallpaperDraft(wallpaper);
    await saveChat({ wallpaper });
  }

  async function uploadWallpaper(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('Choose a JPG, PNG, or WebP image.');
      event.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Wallpaper images must be 5 MB or smaller.');
      event.target.value = '';
      return;
    }
    setUploading(true);
    try {
      const { image } = await api.upload('/uploads/image', file);
      selectWallpaper({ type: 'custom', value: '', customImageUrl: image.url });
      toast.success('Wallpaper uploaded. Preview it, then apply.');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  }

  const previewStyle = wallpaperDraft.type === 'custom'
    ? { backgroundImage: `url("${wallpaperDraft.customImageUrl}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : wallpaperDraft.type === 'solid'
      ? { background: wallpaperDraft.value }
      : wallpaperDraft.type === 'pattern'
        ? { background: patterns.find((item) => item.id === wallpaperDraft.value)?.preview ?? '#f7f5fb' }
        : {};

  return (
    <>
      <div className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">CHAT WALLPAPER</span><h2>Conversation background</h2><p>Choose a wallpaper for your chats on every device.</p></div><span className="settings-panel-icon"><Palette size={20} /></span></div>
        <div className="chat-wallpaper-preview" style={previewStyle} aria-label="Wallpaper preview">
          <div><span /><p>Hello there</p></div>
        </div>
        <div className="chat-wallpaper-section">
          <strong>Preset colors</strong>
          <div className="chat-wallpaper-swatches" role="radiogroup" aria-label="Wallpaper colors">
            {colors.map((color) => (
              <button key={color.value} type="button" role="radio" aria-checked={wallpaperDraft.type === 'solid' && wallpaperDraft.value === color.value} title={color.label} className={wallpaperDraft.type === 'solid' && wallpaperDraft.value === color.value ? 'is-selected' : ''} style={{ background: color.value }} onClick={() => selectWallpaper({ type: 'solid', value: color.value, customImageUrl: '' })}>
                <span className="settings-sr-only">{color.label}</span>
              </button>
            ))}
            <button type="button" role="radio" aria-checked={wallpaperDraft.type === 'default'} className={wallpaperDraft.type === 'default' ? 'is-selected wallpaper-default' : 'wallpaper-default'} onClick={() => selectWallpaper({ type: 'default', value: '', customImageUrl: '' })}>Default</button>
          </div>
        </div>
        <div className="chat-wallpaper-section">
          <strong>Patterns</strong>
          <div className="chat-wallpaper-patterns">
            {patterns.map((pattern) => (
              <button key={pattern.id} type="button" role="radio" aria-checked={wallpaperDraft.type === 'pattern' && wallpaperDraft.value === pattern.id} className={wallpaperDraft.type === 'pattern' && wallpaperDraft.value === pattern.id ? 'is-selected' : ''} onClick={() => selectWallpaper({ type: 'pattern', value: pattern.id, customImageUrl: '' })}>
                <span style={{ background: pattern.preview }} />
                <small>{pattern.label}</small>
              </button>
            ))}
          </div>
        </div>
        <div className="chat-wallpaper-actions">
          <button type="button" className="settings-secondary-button" onClick={() => wallpaperPicker.current?.click()} disabled={!chatPreferencesLoaded || uploading || saving}><ImagePlus size={17} />{uploading ? 'Uploading…' : 'Upload image'}</button>
          <input ref={wallpaperPicker} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={uploadWallpaper} />
          <button type="button" className="settings-secondary-button" onClick={resetWallpaper} disabled={!chatPreferencesLoaded || saving}>Reset</button>
          <button type="button" className="settings-primary-button" onClick={applyWallpaper} disabled={!chatPreferencesLoaded || saving || uploading}>{saving ? 'Saving…' : <><Check size={17} /> Apply wallpaper</>}</button>
        </div>
      </div>
      <div className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">MESSAGE BEHAVIOR</span><h2>Messaging</h2></div></div>
        <label className="settings-privacy-row settings-privacy-checkbox">
          <span><strong>Enter to send</strong><small>Send with Enter. Turn off to use Enter for a new line; Shift + Enter always adds a line.</small></span>
          <input type="checkbox" checked={chatPreferences.messages.enterToSend} disabled={!chatPreferencesLoaded || saving} onChange={(event) => saveChat({ messages: { enterToSend: event.target.checked } })} />
        </label>
        <label className="settings-privacy-row settings-privacy-checkbox">
          <span><strong>Link previews</strong><small>Add a safe link summary for URLs in messages. URLs remain clickable when previews are off.</small></span>
          <input type="checkbox" checked={chatPreferences.messages.linkPreviews} disabled={!chatPreferencesLoaded || saving} onChange={(event) => saveChat({ messages: { linkPreviews: event.target.checked } })} />
        </label>
        <label className="settings-privacy-row settings-privacy-checkbox">
          <span><strong>Message timestamps</strong><small>Show the send time below each message.</small></span>
          <input type="checkbox" checked={chatPreferences.messages.showTimestamps} disabled={!chatPreferencesLoaded || saving} onChange={(event) => saveChat({ messages: { showTimestamps: event.target.checked } })} />
        </label>
      </div>
      <div className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">MEDIA</span><h2>Downloads and previews</h2></div></div>
        <label className="settings-privacy-row settings-privacy-checkbox">
          <span><strong>Auto-load received images</strong><small>Load Cloudinary images automatically. Turning this off keeps them unloaded until you tap.</small></span>
          <input type="checkbox" checked={chatPreferences.media.autoDownloadImages} disabled={!chatPreferencesLoaded || saving} onChange={(event) => saveChat({ media: { autoDownloadImages: event.target.checked } })} />
        </label>
        <label className="settings-privacy-row settings-privacy-checkbox">
          <span><strong>Save received media</strong><small>Allow download controls in the image viewer. Device saving follows browser permission.</small></span>
          <input type="checkbox" checked={chatPreferences.media.saveReceivedMedia} disabled={!chatPreferencesLoaded || saving} onChange={(event) => saveChat({ media: { saveReceivedMedia: event.target.checked } })} />
        </label>
        <SettingsRow icon={Info} title="Videos and documents" description="This build currently sends only images, so video and document download preferences are reserved for future media support." />
      </div>
    </>
  );
}

function formatSettingsDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
}

function SecuritySettings() {
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get('/auth/sessions')
      .then(({ sessions: current }) => {
        if (active) setSessions(current ?? []);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || 'Sessions could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [reloadKey]);

  async function revokeSession(session) {
    setBusy(session.sessionId);
    try {
      await api.delete(`/auth/sessions/${encodeURIComponent(session.sessionId)}`);
      setSessions((current) => current.filter((item) => item.sessionId !== session.sessionId));
      toast.success('Session signed out');
    } catch (revokeError) {
      toast.error(revokeError.message);
    } finally {
      setBusy('');
    }
  }

  async function revokeOthers() {
    setBusy('others');
    try {
      const { revokedCount } = await api.post('/auth/sessions/logout-others', {});
      setSessions((current) => current.filter((session) => session.isCurrent));
      toast.success(revokedCount ? 'Other sessions signed out' : 'There are no other active sessions');
    } catch (revokeError) {
      toast.error(revokeError.message);
    } finally {
      setBusy('');
    }
  }

  const otherSessions = sessions.filter((session) => !session.isCurrent);

  return (
    <>
      <div className="settings-panel">
        <div className="settings-panel-heading">
          <div><span className="settings-kicker">ACCOUNT PROTECTION</span><h2>Active sessions</h2><p>Review and end sign-ins connected to your account.</p></div>
          <span className="settings-panel-icon"><Shield size={20} /></span>
        </div>
        {loading ? (
          <p className="settings-inline-status" role="status">Loading sessions…</p>
        ) : error ? (
          <>
            <p className="settings-inline-status" role="alert">{error}</p>
            <button type="button" className="settings-secondary-button" onClick={() => setReloadKey((key) => key + 1)}>Try again</button>
          </>
        ) : (
          <div className="settings-session-list">
            {sessions.map((session) => (
              <article className="settings-session-card" key={session.sessionId}>
                <span className="settings-info-icon"><HardDrive size={19} aria-hidden="true" /></span>
                <div className="settings-session-copy">
                  <strong>{session.isCurrent ? 'This device' : session.userAgent || 'Unknown device'}</strong>
                  {session.isCurrent && <small>{session.userAgent || 'Current browser session'}</small>}
                  <small>Last active {formatSettingsDate(session.lastActiveAt)}</small>
                  <small>Signed in {formatSettingsDate(session.createdAt)}</small>
                </div>
                {!session.isCurrent && (
                  <button type="button" className="settings-secondary-button" disabled={Boolean(busy)} onClick={() => revokeSession(session)}>
                    {busy === session.sessionId ? 'Signing out…' : 'Sign out'}
                  </button>
                )}
              </article>
            ))}
            {!sessions.length && <p className="settings-empty-state">No active sessions were found.</p>}
          </div>
        )}
        {!loading && !error && otherSessions.length > 0 && (
          <button type="button" className="settings-danger-button settings-session-revoke-all" disabled={Boolean(busy)} onClick={revokeOthers}>
            <LogOut size={17} />{busy === 'others' ? 'Signing out…' : 'Sign out all other sessions'}
          </button>
        )}
        <p className="settings-field-note">Session records expire automatically. Signing out a device invalidates its session and disconnects its live connections.</p>
      </div>
      <div className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">PRIVACY NOTE</span><h2>About message security</h2></div></div>
        <SettingsRow icon={LockKeyhole} title="Transport and account security" description="TwoTalk uses authenticated sessions. Messages are not end-to-end encrypted." />
      </div>
    </>
  );
}

function formatStorageBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unavailable';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

async function measureOfflineCache() {
  if (!('caches' in window)) return { supported: false, bytes: null, entries: 0 };
  const names = (await caches.keys()).filter((name) => name.startsWith('workbox-'));
  let bytes = 0;
  let entries = 0;
  for (const name of names) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const response = await cache.match(request);
      if (!response) continue;
      entries += 1;
      const sizeHeader = Number(response.headers.get('content-length'));
      bytes += Number.isFinite(sizeHeader) && sizeHeader > 0
        ? sizeHeader
        : (await response.clone().blob()).size;
    }
  }
  return { supported: true, bytes, entries };
}

function StorageSettings() {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cache, setCache] = useState(null);
  const [cacheError, setCacheError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  async function refreshCache() {
    setCacheError('');
    try {
      setCache(await measureOfflineCache());
    } catch (cacheLoadError) {
      setCacheError(cacheLoadError.message || 'Offline cache usage could not be measured.');
    }
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get('/storage/me')
      .then((result) => { if (active) setReport(result); })
      .catch((loadError) => { if (active) setError(loadError.message || 'Storage data could not be loaded.'); })
      .finally(() => { if (active) setLoading(false); });
    refreshCache();
    return () => { active = false; };
  }, [reloadKey]);

  async function removeSelected() {
    if (!confirmation) return;
    const selected = confirmation;
    setBusy(true);
    try {
      if (selected.kind === 'message') {
        const result = await api.delete(`/storage/messages/${encodeURIComponent(selected.messageId)}`);
        if (result.cleanup === 'failed') {
          toast.error('The message was removed, but the cloud file could not be deleted. Retry from the unreferenced files list.');
        } else if (result.assetDeleted) {
          toast.success('Image removed from the conversation and storage');
        } else {
          toast.success('Image removed from the conversation. The cloud file is still used elsewhere.');
        }
      } else {
        await api.delete('/storage/assets', { publicId: selected.publicId });
        toast.success('Unreferenced image deleted');
      }
      setConfirmation(null);
      setReloadKey((key) => key + 1);
    } catch (removeError) {
      toast.error(removeError.message);
    } finally {
      setBusy(false);
    }
  }

  async function clearCache() {
    if (!('caches' in window)) {
      toast.error('Offline cache storage is not available in this browser.');
      return;
    }
    setBusy(true);
    try {
      const names = (await caches.keys()).filter((name) => name.startsWith('workbox-'));
      await Promise.all(names.map((name) => caches.delete(name)));
      setConfirmation(null);
      await refreshCache();
      toast.success('Offline app cache cleared');
    } catch (clearError) {
      toast.error(clearError.message || 'The offline app cache could not be cleared.');
    } finally {
      setBusy(false);
    }
  }

  const groupedMessages = new Map();
  for (const image of report?.images ?? []) {
    for (const message of image.messageReferences ?? []) {
      const group = groupedMessages.get(message.conversationId) ?? [];
      group.push({ image, message });
      groupedMessages.set(message.conversationId, group);
    }
  }
  const referencedAssets = new Set((report?.images ?? [])
    .filter((image) => image.messageReferences?.length || image.protectedByProfile || image.protectedByWallpaper)
    .map((image) => image.publicId));
  const unusedImages = (report?.images ?? []).filter((image) => image.canDeleteAsset && !referencedAssets.has(image.publicId));

  return (
    <>
      <div className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">CLOUDINARY MEDIA</span><h2>Your uploaded images</h2><p>Current images uploaded to your account’s TwoTalk folder. This is not your Cloudinary account quota.</p></div><span className="settings-panel-icon"><Database size={20} /></span></div>
        {loading ? (
          <p className="settings-inline-status" role="status">Loading media usage…</p>
        ) : error ? (
          <>
            <p className="settings-inline-status" role="alert">{error}</p>
            <button type="button" className="settings-secondary-button" onClick={() => setReloadKey((key) => key + 1)}>Try again</button>
          </>
        ) : (
          <>
            <div className="settings-storage-summary">
              <SettingsRow icon={ImagePlus} title="Images" description={`${report.totals.imageCount} uploaded image${report.totals.imageCount === 1 ? '' : 's'}`} trailing={<strong>{formatStorageBytes(report.totals.imageBytes)}</strong>} />
              <SettingsRow icon={FileText} title="Videos, audio and documents" description="These media types are not supported by the current upload flow." />
            </div>
            <p className="settings-field-note">File sizes come from Cloudinary metadata. The app does not receive Cloudinary account-wide quota or network transfer totals.</p>
            {groupedMessages.size > 0 && (
              <div className="settings-storage-groups">
                <h3>Images by conversation</h3>
                {[...groupedMessages.entries()].map(([conversationId, items]) => (
                  <section className="settings-storage-group" key={conversationId}>
                    <h4>Conversation · {conversationId.slice(-6)}</h4>
                    {items.map(({ image, message }) => (
                      <article className="settings-storage-item" key={message.id}>
                        <a href={image.url} target="_blank" rel="noreferrer" aria-label="Open uploaded image">
                          <img src={image.url} alt="" loading="lazy" />
                        </a>
                        <div className="settings-storage-item-copy">
                          <strong>{image.format?.toUpperCase() || 'Image'}{image.large ? ' · Large file' : ''}</strong>
                          <small>{formatStorageBytes(image.bytes)} · {formatSettingsDate(message.createdAt)}</small>
                        </div>
                        <button type="button" className="settings-danger-button settings-icon-action" aria-label="Remove this image message and its unused cloud file" title="Remove image message" disabled={busy} onClick={() => setConfirmation({ kind: 'message', messageId: message.id })}>
                          <Trash2 size={17} />
                        </button>
                      </article>
                    ))}
                  </section>
                ))}
              </div>
            )}
            {unusedImages.length > 0 && (
              <section className="settings-storage-groups">
                <h3>Unreferenced uploads</h3>
                {unusedImages.map((image) => (
                  <article className="settings-storage-item" key={image.publicId}>
                    <a href={image.url} target="_blank" rel="noreferrer" aria-label="Open unreferenced image">
                      <img src={image.url} alt="" loading="lazy" />
                    </a>
                    <div className="settings-storage-item-copy">
                      <strong>{image.format?.toUpperCase() || 'Image'}{image.large ? ' · Large file' : ''}</strong>
                      <small>{formatStorageBytes(image.bytes)} · {formatSettingsDate(image.createdAt)}</small>
                    </div>
                    <button type="button" className="settings-danger-button settings-icon-action" aria-label="Delete unreferenced image" title="Delete unreferenced image" disabled={busy} onClick={() => setConfirmation({ kind: 'asset', publicId: image.publicId })}>
                      <Trash2 size={17} />
                    </button>
                  </article>
                ))}
              </section>
            )}
            {!report.images.length && <p className="settings-empty-state">No images are currently stored in your TwoTalk upload folder.</p>}
          </>
        )}
      </div>
      <div className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">OFFLINE DATA</span><h2>App cache</h2><p>Measured from this browser’s Workbox offline cache.</p></div><span className="settings-panel-icon"><HardDrive size={20} /></span></div>
        {cache?.supported
          ? <SettingsRow icon={HardDrive} title="Cached app files" description={`${cache.entries} cached responses`} trailing={<strong>{formatStorageBytes(cache.bytes)}</strong>} />
          : <SettingsRow icon={HardDrive} title="Cache measurement" description={cache ? 'Cache Storage is not supported by this browser.' : 'Measuring cached files…'} />}
        {cacheError && <p className="settings-inline-status" role="alert">{cacheError}</p>}
        <p className="settings-field-note">Clear Cache removes only offline app files. It does not clear messages, saved preferences, authentication credentials, or Cloudinary media.</p>
        <button type="button" className="settings-secondary-button" disabled={busy || !cache?.supported || !cache.entries} onClick={() => setConfirmation({ kind: 'cache' })}>
          <Trash2 size={17} /> Clear Cache
        </button>
      </div>
      <div className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">MEDIA PREFERENCES</span><h2>Automatic downloads</h2><p>Only received images currently support automatic loading.</p></div><span className="settings-panel-icon"><Wifi size={20} /></span></div>
        <SettingsRow icon={ImagePlus} title="Images" description="Manage automatic image loading in Chats settings." trailing={<Link className="settings-secondary-button" to="/settings/chats">Open Chats</Link>} />
        <SettingsRow icon={Info} title="Network type and other media" description="Wi-Fi/mobile rules, videos, audio and documents are not supported by this build." />
      </div>
      {confirmation?.kind === 'cache' ? (
        <ConfirmDialog
          title="Clear offline app cache?"
          message="This removes cached app files so the site can download them again. Messages, saved preferences, login credentials, and uploaded media are not affected."
          confirmLabel="Clear Cache"
          busyLabel="Clearing…"
          busy={busy}
          onConfirm={clearCache}
          onCancel={() => !busy && setConfirmation(null)}
        />
      ) : confirmation && (
        <ConfirmDialog
          title={confirmation.kind === 'message' ? 'Remove this image?' : 'Delete this unreferenced image?'}
          message={confirmation.kind === 'message'
            ? 'The image message will be removed for both participants. Its Cloudinary file is deleted only when no other message, profile, or wallpaper uses it.'
            : 'This permanently deletes the uploaded image from Cloudinary. It is not referenced by a message, profile photo, or wallpaper.'}
          confirmLabel="Delete image"
          busyLabel="Deleting…"
          busy={busy}
          onConfirm={removeSelected}
          onCancel={() => !busy && setConfirmation(null)}
        />
      )}
    </>
  );
}

const HELP_ARTICLES = [
  ['Getting started', 'Create an account with a username, phone number, and password. Sign in with your username or phone number.'],
  ['Messages and media', 'Open a conversation to send text, reply, react, edit your own text messages, and share images. Images can be loaded manually when automatic image loading is off.'],
  ['Audio and video calls', 'Use the call controls in a conversation or the Calls page to start an audio or video call. Your browser may ask for microphone or camera permission.'],
  ['Privacy and blocked accounts', 'Privacy settings control profile visibility, online/last-seen details, phone discovery, and read receipts. Contacts visibility stays hidden until a verified contact relationship is available.'],
  ['Sessions and account security', 'Review active sessions in Security, sign out a particular device, or sign out all other sessions. Changing your password also signs out other sessions.'],
  ['Notifications', 'Enable background notifications for this browser or device from Notifications settings. Browser and operating-system permissions must also allow them.'],
  ['Storage and cache', 'Storage & Data shows Cloudinary-reported sizes for your uploaded images and the measured offline app cache. It does not show Cloudinary account quota or network transfer totals.']
];

function HelpSupportSettings() {
  const [category, setCategory] = useState('other');
  const [description, setDescription] = useState('');
  const [technicalDetails, setTechnicalDetails] = useState('');
  const [sending, setSending] = useState(false);

  async function copyContact(value, label) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is not available in this browser.');
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch (error) {
      toast.error(error.message || `Could not copy ${label.toLowerCase()}.`);
    }
  }

  async function submitReport(event) {
    event.preventDefault();
    setSending(true);
    try {
      await api.post('/support/reports', { category, description, technicalDetails });
      setDescription('');
      setTechnicalDetails('');
      toast.success('Problem report submitted');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <section className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">CONTACT SUPPORT</span><h2>We’re here to help</h2><p>Reach support directly or copy the contact details.</p></div><span className="settings-panel-icon"><CircleHelp size={20} /></span></div>
        <div className="settings-contact-actions">
          <a className="settings-secondary-button" href="tel:6387847584"><Phone size={17} /> Call support</a>
          <button type="button" className="settings-secondary-button" onClick={() => copyContact('6387847584', 'Phone number')}><Copy size={17} /> Copy phone</button>
          <a className="settings-secondary-button" href="mailto:satyamchaudhary1152@gmail.com"><Mail size={17} /> Email support</a>
          <button type="button" className="settings-secondary-button" onClick={() => copyContact('satyamchaudhary1152@gmail.com', 'Email address')}><Copy size={17} /> Copy email</button>
        </div>
        <p className="settings-contact-detail"><Phone size={16} /> 6387847584</p>
        <p className="settings-contact-detail"><Mail size={16} /> satyamchaudhary1152@gmail.com</p>
      </section>
      <section className="settings-panel">
        <div className="settings-panel-heading"><div><span className="settings-kicker">HELP CENTER</span><h2>TwoTalk guide</h2><p>Instructions for features available in this build.</p></div><span className="settings-panel-icon"><FileText size={20} /></span></div>
        <div className="settings-faq-list">
          {HELP_ARTICLES.map(([title, body]) => (
            <details key={title}>
              <summary>{title}<ChevronRight size={17} aria-hidden="true" /></summary>
              <p>{body}</p>
            </details>
          ))}
        </div>
      </section>
      <form className="settings-panel settings-report-form" onSubmit={submitReport}>
        <div className="settings-panel-heading"><div><span className="settings-kicker">REPORT A PROBLEM</span><h2>Send a report</h2><p>Reports are associated with your signed-in account and stored for support follow-up.</p></div><span className="settings-panel-icon"><MessageCircle size={20} /></span></div>
        <label className="settings-field-label" htmlFor="support-category">Category</label>
        <select id="support-category" className="settings-field" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="account">Account</option>
          <option value="privacy">Privacy</option>
          <option value="messaging">Messaging</option>
          <option value="media">Media</option>
          <option value="calls">Calls</option>
          <option value="notifications">Notifications</option>
          <option value="other">Other</option>
        </select>
        <label className="settings-field-label" htmlFor="support-description">What happened?</label>
        <textarea id="support-description" className="settings-field settings-report-textarea" minLength={10} maxLength={5000} required value={description} onChange={(event) => setDescription(event.target.value)} />
        <label className="settings-field-label" htmlFor="support-technical-details">Optional technical details</label>
        <textarea id="support-technical-details" className="settings-field settings-report-textarea" maxLength={2000} value={technicalDetails} onChange={(event) => setTechnicalDetails(event.target.value)} />
        <p className="settings-field-note">Do not include passwords, verification codes, or other sensitive information.</p>
        <button className="settings-primary-button" type="submit" disabled={sending || description.trim().length < 10}>
          {sending ? 'Submitting…' : <><ExternalLink size={17} /> Submit report</>}
        </button>
      </form>
    </>
  );
}

function AboutSettings() {
  return (
    <div className="settings-panel settings-about-panel">
      <div className="settings-about-mark"><MessageCircle size={28} /></div>
      <span className="settings-kicker">A LITTLE MORE PERSONAL</span>
      <h2>TwoTalk</h2>
      <p>A private space for conversations that matter.</p>
      <SettingsRow icon={Info} title="App version" description={appPackage.version} />
      <SettingsRow icon={LockKeyhole} title="Privacy note" description="TwoTalk is not end-to-end encrypted." />
      <SettingsRow icon={Phone} title="Developer support" description="6387847584" trailing={<a href="tel:6387847584" aria-label="Call support"><Phone size={18} /></a>} />
      <SettingsRow icon={Mail} title="Email" description="satyamchaudhary1152@gmail.com" trailing={<a href="mailto:satyamchaudhary1152@gmail.com" aria-label="Email support"><Mail size={18} /></a>} />
      <p className="settings-field-note">No legal pages or certifications are listed because none are configured in this application.</p>
    </div>
  );
}

function MusicSettings() {
  return (
    <div className="settings-syncplay-card">
      <div className="settings-syncplay-art"><Music size={30} /></div>
      <span className="settings-kicker">TWO TALK · LISTEN TOGETHER</span>
      <h2>TwoTalk SyncPlay</h2>
      <p>Shared music playback and provider connections are not available yet. This preview does not play audio or connect to a music service.</p>
      <div className="settings-preview-controls" aria-label="Disabled SyncPlay preview controls">
        <button type="button" aria-label="Previous track (preview only)" disabled><SkipBack size={18} /></button>
        <button type="button" aria-label="Playback unavailable" disabled><Play size={19} /></button>
        <button type="button" aria-label="Pause unavailable" disabled><Pause size={18} /></button>
        <button type="button" aria-label="Next track (preview only)" disabled><SkipForward size={18} /></button>
      </div>
      <span className="settings-coming-soon"><Headphones size={15} /> Concept preview · playback unavailable</span>
    </div>
  );
}

function CategoryContent({ category, user, onUserUpdated, theme, onThemeChange }) {
  switch (category.id) {
    case 'account':
      return (
        <>
          <ProfileSettings user={user} onUserUpdated={onUserUpdated} />
          <PasswordChangeForm />
        </>
      );
    case 'privacy':
  return (
    <>
      <PrivacySettings />
      <BlockedUsersSettings />
    </>
  );

case 'notifications':
  return <NotificationSettings userId={user._id} />;

case 'appearance':
  return <AppearanceSettings theme={theme} onThemeChange={onThemeChange} />;
    case 'chats':
      return <ChatsSettings />;
    case 'music-syncplay':
      return <MusicSettings />;
    case 'security':
      return <SecuritySettings />;
    case 'storage-data':
      return <StorageSettings />;
    case 'help-support':
      return <HelpSupportSettings />;
    case 'about':
      return <AboutSettings />;
    default:
      return null;
  }
}

export default function SettingsPage() {
  const { category: categoryId } = useParams();
  const location = useLocation();
  const { user, setUser, logout } = useAuth();
  const { theme, setTheme } = useAuthenticatedApp();
  const [search, setSearch] = useState('');
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const category = SETTINGS_CATEGORIES.find((item) => item.id === categoryId);

  async function handleLogout() {
    setLogoutBusy(true);
    try {
      await logout();
      setLogoutConfirmOpen(false);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setLogoutBusy(false);
    }
  }

  if (categoryId && !category) return <Navigate to="/settings" replace state={location.state} />;

  if (!category) {
    const query = search.trim().toLocaleLowerCase();
    const visibleCategories = SETTINGS_CATEGORIES.filter((item) => (
      !query || `${item.title} ${item.description} ${item.keywords}`.toLocaleLowerCase().includes(query)
    ));
    const returnTo = location.state?.returnTo || '/';

    return (
      <section className="settings-page settings-page-home">
        <div className="settings-page-shell">
          <header className="settings-page-header">
            <Link to={returnTo} replace className="settings-back-button" aria-label="Back to TwoTalk"><ArrowLeft size={20} /></Link>
            <div><span className="settings-kicker">YOUR SPACE, YOUR WAY</span><h1>Settings</h1><p>Make TwoTalk feel a little more like you.</p></div>
          </header>
          <section className="settings-profile-summary">
            <Avatar user={user} size="xl" />
            <div className="settings-summary-copy"><span className="settings-kicker">YOUR PROFILE</span><strong>{user.displayName}</strong><small>{user.username ? `@${user.username}` : 'Personal profile'}</small></div>
            <Link className="settings-profile-link" to="/settings/account" state={location.state}>Edit profile <ChevronRight size={17} /></Link>
          </section>
          <label className="settings-search">
            <Search size={19} aria-hidden="true" />
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search settings" aria-label="Search settings" />
          </label>
          <nav className="settings-category-grid" aria-label="Settings categories">
            {visibleCategories.map(({ id, title, description, icon: Icon }) => (
              <Link key={id} className="settings-category-card" to={`/settings/${id}`} state={location.state}>
                <span className="settings-category-icon"><Icon size={21} /></span>
                <span className="settings-category-copy"><strong>{title}</strong><small>{description}</small></span>
                <ChevronRight className="settings-category-chevron" size={19} />
              </Link>
            ))}
            {!visibleCategories.length && <p className="settings-empty-search">No settings match that search.</p>}
          </nav>
          <p className="settings-device-note">Some preferences are saved on this device only.</p>
          <section className="settings-logout-action" aria-labelledby="settings-logout-title">
            <div className="settings-logout-copy">
              <span className="settings-logout-icon"><LogOut size={20} aria-hidden="true" /></span>
              <span className="settings-logout-text"><strong id="settings-logout-title">Sign out</strong><small>End this session on this device.</small></span>
            </div>
            <button type="button" className="settings-danger-button" onClick={() => setLogoutConfirmOpen(true)}>
              <LogOut size={17} /> Sign out
            </button>
          </section>
        </div>
        {logoutConfirmOpen && (
          <ConfirmDialog
            title="Sign out of TwoTalk?"
            message="This will end your current session on this device. You can sign in again at any time."
            confirmLabel="Sign out"
            busyLabel="Signing out…"
            busy={logoutBusy}
            onConfirm={handleLogout}
            onCancel={() => !logoutBusy && setLogoutConfirmOpen(false)}
          />
        )}
      </section>
    );
  }

  return (
    <section className="settings-page">
      <div className="settings-page-shell">
        <header className="settings-page-header settings-category-header">
          <Link to="/settings" state={location.state} className="settings-back-button" aria-label="Back to settings"><ArrowLeft size={20} /></Link>
          <div><span className="settings-kicker">SETTINGS</span><h1>{category.title}</h1><p>{category.description}</p></div>
        </header>
        <div className="settings-category-content">
          <CategoryContent category={category} user={user} onUserUpdated={setUser} theme={theme} onThemeChange={setTheme} />
        </div>
      </div>
    </section>
  );
}
