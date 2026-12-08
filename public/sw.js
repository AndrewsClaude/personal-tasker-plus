/* Tasker service worker: offline shell + user-confirmed updates.
 * __SHELL_VERSION__ is stamped by scripts/postbuild.mjs at build time,
 * so every deploy ships a fresh CACHE (activate drops the previous one).
 * Plain JS, served from /sw.js (scope "/").
 */
const CACHE = 'tasker-shell-__SHELL_VERSION__'
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
]
const OFFLINE_TEXT = {
  ru: 'Нет соединения. Показаны сохранённые данные.',
  en: 'No connection. Showing saved data.',
}

function offlineLang(acceptLanguage) {
  const v = String(acceptLanguage || '')
  return v.slice(0, 2).toLowerCase() === 'en' ? 'en' : 'ru'
}

function offlinePage(request) {
  const lang = offlineLang(request.headers.get('Accept-Language'))
  const t =
    lang === 'en'
      ? { title: 'You are offline', retry: 'Retry' }
      : { title: 'Вы офлайн', retry: 'Повторить' }
  const html =
    '<!doctype html><html lang="' +
    lang +
    '"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Tasker</title><body style="font-family:system-ui;text-align:center;padding:40px">' +
    '<h1>Tasker</h1><p>' +
    t.title +
    '</p>' +
    '<button onclick="location.reload()">' +
    t.retry +
    '</button></body></html>'
  return new Response(html, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

// Fire-and-forget cache write: quota or odd responses must never break the page.
function cachePut(request, response) {
  try {
    const copy = response.clone()
    void caches
      .open(CACHE)
      .then((c) => c.put(request, copy))
      .catch(() => {})
  } catch {
    /* cloning a used body: skip caching */
  }
}

function offlineResponse(request) {
  const lang = offlineLang(request.headers.get('Accept-Language'))
  return new Response(JSON.stringify({ error: OFFLINE_TEXT[lang] }), {
    status: 503,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}

self.addEventListener('install', (event) => {
  // Do NOT skipWaiting here: the page asks the user first
  // ("Доступно обновление → Обновить"), then posts SKIP_WAITING.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') void self.skipWaiting()
})

function notifyTest(title, body) {
  return self.registration.showNotification(title, {
    body,
    tag: 'push-test',
    icon: '/icon-192.png',
    data: { url: '/' },
  })
}

// Push is a wake-up ping: the server keeps no payload (no encryption
// needed), the worker fetches what is actually due and renders it.
self.addEventListener('push', (event) => {
  event.waitUntil(
    fetch('/api/push/pending')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const items = (data && data.notifications) || []
        if (items.length > 0) {
          return Promise.all(
            items.map((n) =>
              self.registration.showNotification(n.title, {
                body: n.body,
                tag: n.id,
                icon: '/icon-192.png',
                data: { url: '/' },
              }),
            ),
          )
        }
        if (data && data.testTitle)
          return notifyTest(data.testTitle, data.testBody)
        const lang = offlineLang(navigator.language || '')
        return notifyTest(
          lang === 'en' ? 'Notifications on' : 'Уведомления включены',
          lang === 'en'
            ? 'This device will receive reminders.'
            : 'Это устройство будет получать напоминания.',
        )
      })
      .catch(() => {
        const lang = offlineLang(navigator.language || '')
        return notifyTest(
          lang === 'en' ? 'You have due tasks' : 'Есть задачи с наступившим сроком',
          '',
        )
      }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((list) => {
        const open = list.find((c) => 'focus' in c)
        if (open) return open.focus()
        const url =
          (event.notification.data && event.notification.data.url) || '/'
        return self.clients.openWindow(url)
      }),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // App navigations: network first, fall back to the cached shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) cachePut('/', res)
          return res
        })
        .catch(() =>
          caches.match('/').then((cached) => cached || offlinePage(request)),
        ),
    )
    return
  }

  // API reads: network first; offline -> stale cache, else 503 JSON.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) cachePut(request, res)
          return res
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || offlineResponse(request)),
        ),
    )
    return
  }

  // Hashed build assets, icons, manifest: cache first.
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((res) => {
          if (res && res.ok) cachePut(request, res)
          return res
        }),
    ),
  )
})
