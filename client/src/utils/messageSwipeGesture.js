export function matchesSwipeGesture(swipeGesture, messageId) {
  return messageId != null && swipeGesture?.messageId === messageId;
}
