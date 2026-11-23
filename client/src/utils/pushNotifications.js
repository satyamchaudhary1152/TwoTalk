import { api } from '../services/api';

const deviceIdStorageKey = 'twotalk-push-device-id';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const registrationsInFlight = new Map();
const deviceOperations = new Map();

function preferenceKey(kind, userId, deviceId) {
  return `twotalk-push-${kind}:${String(userId)}:${deviceId}`;
}

function runDeviceOperation(key, operation) {
  const previous = deviceOperations.get(key) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  const queued = current.finally(() => {
    if (deviceOperations.get(key) === queued) deviceOperations.delete(key);
  });
  deviceOperations.set(key, queued);
  return queued;
}

function createDeviceId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getPushDeviceId() {
  const existing = window.localStorage.getItem(deviceIdStorageKey);
  if (existing && uuidPattern.test(existing)) return existing;
  const deviceId = createDeviceId();
  window.localStorage.setItem(deviceIdStorageKey, deviceId);
  return deviceId;
}

export function supportsPushNotifications() {
  return 'Notification' in window
    && 'serviceWorker' in navigator
    && 'PushManager' in window;
}

export async function hasLocalPushSubscription() {
  if (!supportsPushNotifications()) return false;
  const registration = await navigator.serviceWorker.getRegistration();
  return Boolean(await registration?.pushManager.getSubscription());
}

export function applicationServerKeyBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = window.atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function isPushOnboardingDismissed(userId, deviceId = getPushDeviceId()) {
  return window.localStorage.getItem(preferenceKey('onboarding-dismissed', userId, deviceId)) === 'true';
}

export function dismissPushOnboarding(userId, deviceId = getPushDeviceId()) {
  window.localStorage.setItem(preferenceKey('onboarding-dismissed', userId, deviceId), 'true');
}

export function isPushOnboardingOptedOut(userId, deviceId = getPushDeviceId()) {
  return window.localStorage.getItem(preferenceKey('onboarding-opted-out', userId, deviceId)) === 'true';
}

function setPushOnboardingOptOut(userId, deviceId, optedOut) {
  const key = preferenceKey('onboarding-opted-out', userId, deviceId);
  if (optedOut) window.localStorage.setItem(key, 'true');
  else window.localStorage.removeItem(key);
}

function isDevicePushRegistered(userId, deviceId) {
  return window.localStorage.getItem(preferenceKey('registered', userId, deviceId)) === 'true';
}

function setDevicePushRegistered(userId, deviceId, registered) {
  const key = preferenceKey('registered', userId, deviceId);
  if (registered) window.localStorage.setItem(key, 'true');
  else window.localStorage.removeItem(key);
}

function assertVapidPublicKeyMatches(config) {
  const buildPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim();
  if (config?.publicKey && buildPublicKey && buildPublicKey !== config.publicKey) {
    throw new Error('Notification keys do not match. Please contact the TwoTalk administrator.');
  }
}

async function createDevicePushSubscription({ userId, deviceId, knownConfig, permissionRequest }) {
  if (!supportsPushNotifications()) return { status: 'unsupported' };
  assertVapidPublicKeyMatches(knownConfig);
  const permission = permissionRequest ? await permissionRequest : Notification.permission;
  const config = await api.get(`/push/config?deviceId=${encodeURIComponent(deviceId)}`);
  if (!config.configured || !config.publicKey) return { status: 'unconfigured', config };

  assertVapidPublicKeyMatches(config);
  if (permission === 'denied') return { status: 'denied', config };
  if (permission !== 'granted') return { status: 'permission-required', config };

  const currentRegistration = await navigator.serviceWorker.getRegistration();
  if (!currentRegistration) throw new Error('No service worker is registered. Refresh TwoTalk and try again.');
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  let createdSubscription = false;
  if (subscription && !config.enabled && userId && isDevicePushRegistered(userId, deviceId)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKeyBytes(config.publicKey)
    });
    createdSubscription = true;
  }
  try {
    await api.post('/push/subscriptions', {
      deviceId,
      subscription: subscription.toJSON()
    });
  } catch (error) {
    if (createdSubscription) {
      try {
        await subscription.unsubscribe();
      } catch {
        throw new Error(`${error.message} The browser subscription could not be removed.`);
      }
    }
    throw error;
  }
  if (userId) {
    setDevicePushRegistered(userId, deviceId, true);
    setPushOnboardingOptOut(userId, deviceId, false);
  }
  return { status: 'enabled', config: { ...config, enabled: true }, deviceId };
}

export function registerDevicePushSubscription({
  userId,
  requestPermission = false,
  knownConfig
} = {}) {
  if (!supportsPushNotifications()) return Promise.resolve({ status: 'unsupported' });
  const deviceId = getPushDeviceId();
  const registrationKey = `${String(userId)}:${deviceId}`;
  const existing = registrationsInFlight.get(registrationKey);
  if (existing) return existing;
  assertVapidPublicKeyMatches(knownConfig);
  const permissionRequest = requestPermission && Notification.permission === 'default'
    ? Notification.requestPermission()
    : null;
  const registration = runDeviceOperation(registrationKey, () => createDevicePushSubscription({
    userId,
    deviceId,
    knownConfig,
    permissionRequest
  }));
  registrationsInFlight.set(registrationKey, registration);
  return registration.finally(() => {
    if (registrationsInFlight.get(registrationKey) === registration) {
      registrationsInFlight.delete(registrationKey);
    }
  });
}

export function disableDevicePushNotifications({ userId, rememberOptOut = true } = {}) {
  const deviceId = getPushDeviceId();
  const registrationKey = `${String(userId)}:${deviceId}`;
  return runDeviceOperation(registrationKey, async () => {
    await api.delete('/push/subscriptions', { deviceId });
    if (userId) {
      setDevicePushRegistered(userId, deviceId, false);
      if (rememberOptOut) setPushOnboardingOptOut(userId, deviceId, true);
    }
    if (supportsPushNotifications()) {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) await subscription.unsubscribe();
    }
  });
}

export async function unsubscribeLocalPush() {
  if (!supportsPushNotifications()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) await subscription.unsubscribe();
}
