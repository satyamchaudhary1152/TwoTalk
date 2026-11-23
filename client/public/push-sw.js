const conversationIdPattern = /^[a-f\d]{24}$/i;
const messageIdPattern = /^[a-f\d]{24}$/i;

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload;
  try {
    payload = event.data.json();
  } catch {
    return;
  }
  if (
    typeof payload?.title !== 'string'
    || typeof payload?.body !== 'string'
    || !conversationIdPattern.test(payload?.conversationId ?? '')
    || !messageIdPattern.test(payload?.messageId ?? '')
  ) return;

  event.waitUntil(self.registration.showNotification(payload.title.slice(0, 80), {
    body: payload.body.slice(0, 180),
    icon: '/icons/icon-192.svg',
    badge: '/icons/icon-192.svg',
    tag: `twotalk-${payload.messageId}`,
    renotify: false,
    vibrate: [100, 50, 100],
    data: {
      conversationId: payload.conversationId,
      messageId: payload.messageId
    }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const conversationId = event.notification.data?.conversationId;
  if (!conversationIdPattern.test(conversationId ?? '')) return;
  const targetUrl = new URL(`/chat/${conversationId}`, self.location.origin);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const appWindow = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (appWindow) {
      try {
        await appWindow.navigate(targetUrl.href);
        await appWindow.focus();
        return;
      } catch {
        // Fall through and open the conversation in a new app window.
      }
    }
    await self.clients.openWindow(targetUrl.href);
  })());
});
