import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import {
  ArrowLeft, Bell, Check, ChevronRight, CircleHelp, Database, Headphones,
  ImagePlus, Info, LockKeyhole, LogOut, MessageCircle, Music, Palette, Pin,
  Pause, Play, Search, Shield, SkipBack, SkipForward, UserRound, UserRoundX
} from 'lucide-react';
import toast from 'react-hot-toast';
import appPackage from '../../package.json';
import Avatar from '../components/Avatar';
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
  { id: 'account', title: 'Account', description: 'Your profile and sign-in details', icon: UserRound, keywords: 'profile username photo display name' },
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
        <SettingsRow icon={LockKeyhole} title="Phone number" description="Your phone number is private and is not shown on your profile." />
      </div>
      {photoViewerOpen && <ProfilePhotoViewer user={user} onClose={() => setPhotoViewerOpen(false)} />}
    </>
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

function CategoryContent({ category, user, onUserUpdated, theme, onThemeChange, onLogout }) {
  switch (category.id) {
    case 'account':
      return <ProfileSettings user={user} onUserUpdated={onUserUpdated} />;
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
      return (
        <div className="settings-panel">
          <div className="settings-panel-heading"><div><span className="settings-kicker">ACCOUNT PROTECTION</span><h2>Security</h2><p>Sign out of this device when you are finished.</p></div><span className="settings-panel-icon"><Shield size={20} /></span></div>
          <SettingsRow icon={Shield} title="Active sessions" description="Session management is not available in this version." />
          <button type="button" className="settings-danger-button" onClick={onLogout}><LogOut size={17} /> Sign out of this device</button>
          <p className="settings-field-note">TwoTalk is a private conversation service and is not end-to-end encrypted.</p>
        </div>
      );
    case 'storage-data':
      return (
        <div className="settings-panel">
          <div className="settings-panel-heading"><div><span className="settings-kicker">DEVICE AND MEDIA</span><h2>Storage & data</h2><p>Storage measurements and media/cache controls are not available in this version.</p></div><span className="settings-panel-icon"><Database size={20} /></span></div>
          <SettingsRow icon={Database} title="Storage usage" description="No storage usage report is available." />
          <SettingsRow icon={ImagePlus} title="Media and cache" description="No local media or cache controls are available." />
        </div>
      );
    case 'help-support':
      return (
        <div className="settings-panel">
          <div className="settings-panel-heading"><div><span className="settings-kicker">WE’RE HERE TO HELP</span><h2>Help & support</h2><p>Support channels are not configured in this app version.</p></div><span className="settings-panel-icon"><CircleHelp size={20} /></span></div>
          <SettingsRow icon={CircleHelp} title="Help center" description="A help center is not available yet." />
          <SettingsRow icon={MessageCircle} title="Feedback" description="In-app feedback is not available yet." />
        </div>
      );
    case 'about':
      return (
        <div className="settings-panel">
          <div className="settings-about-mark"><MessageCircle size={28} /></div>
          <span className="settings-kicker">A LITTLE MORE PERSONAL</span>
          <h2>TwoTalk</h2>
          <p>A private space for conversations that matter.</p>
          <SettingsRow icon={Info} title="App version" description={appPackage.version} />
          <SettingsRow icon={LockKeyhole} title="Privacy note" description="TwoTalk is not end-to-end encrypted." />
        </div>
      );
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
  const category = SETTINGS_CATEGORIES.find((item) => item.id === categoryId);

  async function handleLogout() {
    try {
      await logout();
    } catch (error) {
      toast.error(error.message);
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
        </div>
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
          <CategoryContent category={category} user={user} onUserUpdated={setUser} theme={theme} onThemeChange={setTheme} onLogout={handleLogout} />
        </div>
      </div>
    </section>
  );
}
