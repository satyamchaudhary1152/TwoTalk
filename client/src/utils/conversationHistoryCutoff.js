export function reconcileConversationHistoryCutoff(previous, conversationId, cutoffAt) {
  if (previous.conversationId !== conversationId) {
    return { conversationId, cutoffAt: cutoffAt ?? null };
  }
  return {
    conversationId,
    cutoffAt: cutoffAt ?? previous.cutoffAt ?? null
  };
}
