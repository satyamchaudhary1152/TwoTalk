export function readPinnedConversationIds(storageKey, storage = localStorage) {
  const saved = storage.getItem(storageKey);
  if (saved === null) return new Set();
  const parsed = JSON.parse(saved);
  if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== 'string')) {
    throw new Error('Saved pinned conversations have an invalid format.');
  }
  return new Set(parsed);
}

export function writePinnedConversationIds(storageKey, ids, storage = localStorage) {
  storage.setItem(storageKey, JSON.stringify([...ids]));
}

export function togglePinnedConversation(ids, conversationId) {
  const next = new Set(ids);
  if (next.has(conversationId)) next.delete(conversationId);
  else next.add(conversationId);
  return next;
}

export function removeUnavailablePinnedConversations(ids, conversations) {
  const availableIds = new Set(conversations.map((conversation) => String(conversation._id)));
  return new Set([...ids].filter((id) => availableIds.has(id)));
}
