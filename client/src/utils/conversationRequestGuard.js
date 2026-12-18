export function createConversationRequestGuard(initialConversationId) {
  let activeConversationId = initialConversationId;
  let generation = 0;

  return {
    setConversation(conversationId) {
      if (conversationId === activeConversationId) return;
      activeConversationId = conversationId;
      generation += 1;
    },
    capture() {
      return { conversationId: activeConversationId, generation };
    },
    isCurrent(request) {
      return request.conversationId === activeConversationId && request.generation === generation;
    }
  };
}
