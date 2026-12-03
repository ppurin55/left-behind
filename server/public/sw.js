// Service Worker（実装仕様書 10.3）。push を受けて通知を出し、押されたらページを開く。
// 音はここでは鳴らさない（ページを開いている時は WebSocket 側で鳴らす）。
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = { title: '忘れ物トレイ', body: '' };
  try { d = e.data ? e.data.json() : d; } catch { d.body = e.data ? e.data.text() : ''; }
  // iPhone は通知を出さない push が続くと購読を止めるので、必ず showNotification する
  e.waitUntil(self.registration.showNotification(d.title || '忘れ物トレイ', {
    body: d.body || '',
    tag: d.alert_id ? `alert-${d.alert_id}${d.kind === 'left_behind' ? '-left' : ''}` : undefined,
    renotify: !!(d.alert_id && d.remind),
    silent: !!d.silent,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.location.origin)) { c.navigate(url).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
