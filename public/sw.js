// Shows notifications from the server. Runs even when the dashboard is closed.
addEventListener('push', (e) => {
  const { title, body, url } = e.data.json()
  e.waitUntil(registration.showNotification(title, { body, icon: '/star.svg', data: { url } }))
})
addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(clients.openWindow(e.notification.data.url))
})
