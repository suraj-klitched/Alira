// Zero-Cache Privacy Service Worker: Never stores chats or media locally
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// Volatile RAM Share Target Pool (2-minute TTL, NEVER persisted to disk/IndexedDB)
const shareVaultRam = new Map();
function pruneShareVault() {
  const now = Date.now();
  for (const [k, v] of shareVaultRam.entries()) {
    if (!v || now - v.createdAt > 120000) shareVaultRam.delete(k);
  }
}

self.addEventListener('fetch', (e) => {
  if (e.request.method === 'POST') {
    try {
      const u = new URL(e.request.url);
      if ((u.pathname === '/share-target' || u.pathname === '/v3/share-target')) {
        e.respondWith((async () => {
          try {
            pruneShareVault();
            const fd = await e.request.formData();
            const title = String(fd.get('title') || '').trim();
            const text = String(fd.get('text') || '').trim();
            const url = String(fd.get('url') || '').trim();
            const rawFiles = fd.getAll('files');
            const files = [];
            for (const f of rawFiles) {
              if (f && typeof f === 'object' && typeof f.arrayBuffer === 'function' && f.size > 0) {
                files.push(f);
              }
            }
            const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
            shareVaultRam.set(id, { title, text, url, files, createdAt: Date.now() });
            setTimeout(() => { shareVaultRam.delete(id); }, 125000);
            return Response.redirect(`/?share_id=${encodeURIComponent(id)}`, 303);
          } catch {
            return Response.redirect('/', 303);
          }
        })());
        return;
      }
    } catch {}
  }
  e.respondWith(fetch(e.request, { cache: 'no-store' }).catch(() => new Response('Offline', { status: 503 })));
});

self.addEventListener('push', (e) => {
  let data = { title: 'News Brief', body: 'Headline update' };
  try { data = e.data.json(); } catch {}

  const title = data.title || 'News Brief';
  const options = {
    body: data.body || 'Headline update',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: {
      roomId: data.roomId || '',
      url: data.url || '/',
      articleUrl: data.articleUrl || '',
      isCall: !!data.isCall,
      callerId: data.callerId || '',
      callerName: data.callerName || '',
      callType: data.callType || 'audio',
      ringtone: data.ringtone || ''
    },
    tag: data.tag || 'samvaad-alert',
    renotify: true
  };
  if (data.silent) { options.silent = true; } else if (Array.isArray(data.vibrate) && data.vibrate.length) { options.vibrate = data.vibrate; }
  if (Array.isArray(data.actions) && data.actions.length) {
    options.actions = data.actions;
  }
  if (data.requireInteraction) {
    options.requireInteraction = true;
  }
  if (data.image) {
    options.image = data.image;
  }
  const badgeNum = Number(data.unreadCount || 0);
  const badgeTask = (self.registration && typeof self.registration.setAppBadge === 'function' && badgeNum > 0)
    ? self.registration.setAppBadge(badgeNum).catch(() => {})
    : Promise.resolve();
  e.waitUntil(Promise.all([self.registration.showNotification(title, options), badgeTask]));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  const action = e.action || '';

  if (action === 'decline' && d.callerId) {
    e.waitUntil(
      fetch('/api/calls/decline', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromUserId: d.callerId })
      }).catch(() => {})
    );
    return;
  }

  let targetUrl = d.url || '/';
  if (d.isCall && d.callerId) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    targetUrl = action === 'answer'
      ? `${targetUrl}${sep}call_action=answer`
      : `${targetUrl}${sep}call_action=wake`;
  }

  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          if (d.isCall && d.callerId) {
            client.postMessage({
              type: 'SAMVAAD_CALL_WAKE',
              action: action || 'wake',
              callerId: d.callerId,
              callerName: d.callerName,
              callType: d.callType,
              roomId: d.roomId,
              ringtone: d.ringtone
            });
          } else if (targetUrl.includes('discreet_article=')) {
            client.navigate(targetUrl);
          }
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.action === 'wipe-notifications') {
    e.waitUntil(
      Promise.all([
        self.registration.clearAppBadge ? self.registration.clearAppBadge().catch(() => {}) : Promise.resolve(),
        self.registration.getNotifications().then((notes) => { notes.forEach((n) => n.close()); })
      ])
    );
    return;
  }
  if (e.data && e.data.type === 'SAMVAAD_GET_SHARE' && e.data.shareId) {
    e.waitUntil((async () => {
      pruneShareVault();
      const entry = shareVaultRam.get(e.data.shareId);
      if (entry) shareVaultRam.delete(e.data.shareId);
      let payload = null;
      if (entry) {
        const files = [];
        for (const f of entry.files || []) {
          try {
            const buf = await f.arrayBuffer();
            files.push({
              name: f.name || 'shared_file',
              type: f.type || 'application/octet-stream',
              lastModified: f.lastModified || Date.now(),
              buffer: buf
            });
          } catch {}
        }
        payload = { title: entry.title, text: entry.text, url: entry.url, files };
      }
      const reply = { type: 'SAMVAAD_SHARE_DATA', shareId: e.data.shareId, payload };
      if (e.ports && e.ports[0]) e.ports[0].postMessage(reply);
      else if (e.source) e.source.postMessage(reply);
    })());
  }
});
