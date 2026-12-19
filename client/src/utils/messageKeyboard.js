export function shouldSendOnEnter({ key, shiftKey, ctrlKey, metaKey, enterToSend }) {
  if (key !== 'Enter' || shiftKey) return false;
  return enterToSend || ctrlKey || metaKey;
}
