export function getUserHistoryCutoff(conversation, userId) {
  return conversation.historyCutoffs?.get(String(userId)) ?? null;
}

export function getMessageHistoryCutoff(conversation, userId) {
  const personalCutoff = getUserHistoryCutoff(conversation, userId);
  const bothCutoff = conversation.bothHistoryCutoff ?? null;
  if (!personalCutoff) return bothCutoff;
  if (!bothCutoff) return personalCutoff;
  return personalCutoff > bothCutoff ? personalCutoff : bothCutoff;
}

export function visibleMessagesFilter(conversation, userId) {
  const filter = {
    conversationId: conversation._id,
    deletedForBothAt: null,
    hiddenFor: { $ne: userId }
  };
  const cutoff = getMessageHistoryCutoff(conversation, userId);
  if (cutoff) filter.createdAt = { $gt: cutoff };
  return filter;
}

export function isMessageVisibleToUser(message, conversation, userId) {
  if (!message || !conversation || message.deletedForBothAt) return false;
  if (message.hiddenFor?.some((hiddenUserId) => String(hiddenUserId) === String(userId))) return false;
  const cutoff = getMessageHistoryCutoff(conversation, userId);
  return !cutoff || new Date(message.createdAt) > cutoff;
}
