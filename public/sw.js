// Shows notifications from the server. Runs even when the dashboard is closed.
addEventListener('push', (e) => {
  const { title, body, url } = e.data.json()
  e.waitUntil(registration.showNotification(title, { body, icon: '/star.svg', data: { url } }))
})
addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(clients.openWindow(e.notification.data.url))
})
// Keeps a copy of the app itself, so it still opens while the server is asleep and can offer to start it.
// Tasks and settings are never kept here.
const store = () => caches.open('nightshift')
async function keep(page) {
  const kept = await store()
  const html = await page.clone().text()
  if (html === (await (await kept.match('/'))?.text())) return
  const files = [...html.matchAll(/(?:src|href)="(\/[\w./-]+)"/g)].map((m) => m[1])
  await kept.addAll(files)
  await kept.put('/', page)
  for (const { url } of await kept.keys()) {
    const { pathname } = new URL(url)
    if (/^\/assets\/.+\.(js|css)$/.test(pathname) && !files.includes(pathname)) await kept.delete(url)
  }
}
async function open(path) {
  const old = await (await store()).match(path)
  // The name of an asset changes whenever its contents do.
  if (old && path !== '/') return old
  try {
    // A sleeping server does not refuse a connection. It just never answers.
    const page = await fetch(path, old && { signal: AbortSignal.timeout(2500) })
    if (path === '/' && page.ok) await keep(page.clone()).catch(() => {})
    else if (page.ok) await (await store()).put(path, page.clone())
    return page
  } catch (e) {
    if (old) return old
    throw e
  }
}
addEventListener('install', (e) => {
  skipWaiting()
  e.waitUntil(fetch('/').then(keep))
})
addEventListener('activate', (e) => e.waitUntil(clients.claim()))
addEventListener('fetch', (e) => {
  const { origin, pathname } = new URL(e.request.url)
  if (e.request.method !== 'GET' || origin !== location.origin) return
  if (pathname === '/' || /^\/(assets\/.+|star\.svg|astra\.webmanifest)$/.test(pathname))
    e.respondWith(open(pathname))
})
