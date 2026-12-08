// Career OS push-only service worker (alerts / Web Push). No fetch handler and no
// caching: it exists to show a notification when the server pushes one.

// A notification may open a same-origin path and nothing else.
function safePath(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')
    ? value
    : '/';
}

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const text = (value, fallback) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : fallback;
  // Always show something: iOS revokes a subscription whose pushes stay silent.
  event.waitUntil(
    self.registration.showNotification(text(data.title, 'Career OS'), {
      body: text(data.body, ''),
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      data: { url: safePath(data.url) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safePath(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ('navigate' in client) {
            try {
              await client.navigate(url);
            } catch {
              // Focusing is enough if this window cannot be steered.
            }
          }
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
