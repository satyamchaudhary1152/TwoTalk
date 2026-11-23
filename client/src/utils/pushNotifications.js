import { api } from '../services/api';

const deviceIdStorageKey = 'twotalk-push-device-id';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

export function applicationServerKeyBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = window.atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export async function disableDevicePushNotifications() {
  const deviceId = getPushDeviceId();
  await api.delete('/push/subscriptions', { deviceId });
  if (supportsPushNotifications()) {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription) await subscription.unsubscribe();
  }
}

export async function unsubscribeLocalPush() {
  if (!supportsPushNotifications()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) await subscription.unsubscribe();
}
