const deviceSockets = new Map();

function deviceKey(userId, deviceId) {
  return `${String(userId)}:${deviceId}`;
}

export function registerActiveDeviceSocket(userId, deviceId, socketId) {
  if (!deviceId) return;
  const key = deviceKey(userId, deviceId);
  const sockets = deviceSockets.get(key) ?? new Map();
  sockets.set(socketId, { conversationId: null, visible: false });
  deviceSockets.set(key, sockets);
}

export function updateActiveDeviceSocket(userId, deviceId, socketId, state) {
  if (!deviceId) return;
  const sockets = deviceSockets.get(deviceKey(userId, deviceId));
  if (sockets?.has(socketId)) sockets.set(socketId, state);
}

export function removeActiveDeviceSocket(userId, deviceId, socketId) {
  if (!deviceId) return;
  const key = deviceKey(userId, deviceId);
  const sockets = deviceSockets.get(key);
  if (!sockets) return;
  sockets.delete(socketId);
  if (sockets.size === 0) deviceSockets.delete(key);
}

export function isDeviceViewingConversation(userId, deviceId, conversationId) {
  if (!deviceId) return false;
  const sockets = deviceSockets.get(deviceKey(userId, deviceId));
  return Boolean(sockets && [...sockets.values()].some((state) => (
    state.visible && state.conversationId === String(conversationId)
  )));
}
