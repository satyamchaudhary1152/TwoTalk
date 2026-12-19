import { UserPreferences } from '../models/UserPreferences.js';

export const DEFAULT_CHAT_PREFERENCES = Object.freeze({
  wallpaper: Object.freeze({ type: 'default', value: '', customImageUrl: '' }),
  messages: Object.freeze({ enterToSend: true, linkPreviews: true, showTimestamps: true }),
  media: Object.freeze({
    autoDownloadImages: true,
    autoDownloadVideos: false,
    autoDownloadDocuments: false,
    saveReceivedMedia: true
  })
});

export const DEFAULT_PRIVACY = Object.freeze({
  phoneVisibility: 'everyone',
  phoneDiscovery: 'existing_behavior',
  lastSeenVisibility: 'everyone',
  onlineVisibility: 'everyone',
  profilePhotoVisibility: 'everyone',
  aboutVisibility: 'everyone',
  readReceipts: true
});

const visibleFields = {
  profilePicture: 'profilePhotoVisibility',
  about: 'aboutVisibility',
  phoneNumber: 'phoneVisibility',
  lastSeen: 'lastSeenVisibility',
  isOnline: 'onlineVisibility'
};

function effectivePreferences(document) {
  return {
    privacy: { ...DEFAULT_PRIVACY, ...(document?.privacy ?? {}) },
    chat: {
      wallpaper: { ...DEFAULT_CHAT_PREFERENCES.wallpaper, ...(document?.chat?.wallpaper ?? {}) },
      messages: { ...DEFAULT_CHAT_PREFERENCES.messages, ...(document?.chat?.messages ?? {}) },
      media: { ...DEFAULT_CHAT_PREFERENCES.media, ...(document?.chat?.media ?? {}) }
    },
    revision: document?.revision ?? 1,
    schemaVersion: document?.schemaVersion ?? 1
  };
}

export async function getEffectivePreferences(userId) {
  const document = await UserPreferences.findOne({ user: userId })
    .select('privacy chat revision schemaVersion')
    .lean();
  return effectivePreferences(document);
}

export async function getEffectivePreferencesForUsers(userIds) {
  const ids = [...new Set(userIds.map(String))];
  if (!ids.length) return new Map();
  const documents = await UserPreferences.find({ user: { $in: ids } })
    .select('user privacy chat revision schemaVersion')
    .lean();
  const byUser = new Map(documents.map((document) => [String(document.user), document]));
  return new Map(ids.map((id) => [id, effectivePreferences(byUser.get(id))]));
}

export function canViewerSeeField(preferences, field, viewerId, subjectId) {
  if (String(viewerId) === String(subjectId)) return true;
  const preferenceKey = visibleFields[field];
  const visibility = preferenceKey
    ? preferences?.privacy?.[preferenceKey] ?? DEFAULT_PRIVACY[preferenceKey]
    : null;
  if (visibility === 'everyone') return true;
  // Conversation membership is not proof of a verified contact relationship.
  if (visibility === 'contacts' || visibility === 'nobody') return false;
  return false;
}

export function canDiscoverByPhone(preferences) {
  const discovery = preferences?.privacy?.phoneDiscovery;
  return discovery === 'everyone' || discovery === 'existing_behavior';
}

export function serializeUserForViewer(user, viewerId, preferences) {
  const userId = String(user._id);
  const profile = {
    _id: userId,
    username: user.username,
    displayName: user.displayName,
    profilePicture: canViewerSeeField(preferences, 'profilePicture', viewerId, userId)
      ? user.profilePicture ?? ''
      : '',
    isOnline: canViewerSeeField(preferences, 'isOnline', viewerId, userId)
      ? Boolean(user.isOnline)
      : null,
    lastSeen: canViewerSeeField(preferences, 'lastSeen', viewerId, userId)
      ? user.lastSeen ?? null
      : null
  };
  if (typeof user.about === 'string') {
    profile.about = canViewerSeeField(preferences, 'about', viewerId, userId) ? user.about : '';
  }
  return profile;
}

export async function readReceiptsEnabled(userId) {
  const preferences = await getEffectivePreferences(userId);
  return preferences.privacy.readReceipts === true;
}

export async function canExposeReadReceipt(message, viewerId, conversation, cachedPreference) {
  if (message.status !== 'read' || String(message.senderId) !== String(viewerId)) return true;
  const recipientId = conversation?.participants?.find(
    (participantId) => String(participantId) !== String(message.senderId)
  );
  if (!recipientId) return false;
  const enabled = cachedPreference ?? await readReceiptsEnabled(recipientId);
  return enabled === true;
}
