import { useEffect, useState } from 'react'
import { Bell as Off, BellRing } from 'lucide-react'
const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const apple = /iPhone|iPad/.test(navigator.userAgent)
const current = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
// Turns notifications on or off for this browser only.
export function Bell({
  serverKey,
  post,
  help,
  fail,
}: {
  serverKey: string
  post: (data: object) => Promise<unknown>
  help: () => void
  fail: (message: string) => void
}) {
  const [on, set] = useState(false),
    [busy, lock] = useState(false)
  useEffect(() => {
    if (!supported || Notification.permission !== 'granted') return
    // Registering again on each visit repairs the server's list if it ever lost this browser.
    current()
      .then(async (subscription) => {
        if (!subscription) return
        await post({ action: 'notify', subscription })
        set(true)
      })
      .catch(() => {})
  }, [])
  async function toggle() {
    if (!supported) return help()
    lock(true)
    try {
      if (on) {
        const old = await current()
        if (old) await post({ action: 'unnotify', endpoint: old.endpoint })
        await old?.unsubscribe()
        set(false)
        return
      }
      // Safari only allows this question as the direct result of a tap, so nothing may come before it.
      if ((await Notification.requestPermission()) !== 'granted') return help()
      await navigator.serviceWorker.register('/sw.js')
      const { pushManager } = await navigator.serviceWorker.ready
      // A leftover subscription may belong to an older server key.
      await (await current())?.unsubscribe()
      const raw = atob(serverKey.replace(/-/g, '+').replace(/_/g, '/'))
      const subscription = await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)),
      })
      await post({ action: 'notify', subscription, test: true })
      set(true)
    } catch (e) {
      fail('Could not change notifications. ' + (e as Error).message)
    } finally {
      lock(false)
    }
  }
  return (
    <button className="quiet" onClick={toggle} disabled={busy} aria-pressed={on}>
      {on ? <BellRing /> : <Off />}
      {on ? 'Notifications on' : 'Notify me'}
    </button>
  )
}
export function BellHelp() {
  if (supported)
    return (
      <p>
        Notifications are blocked for Nightshift. Allow them in your {apple ? 'iPhone' : 'browser'}{' '}
        settings, then tap Notify me again.
      </p>
    )
  return apple ? (
    <>
      <p>On iPhone and iPad, notifications only work from a Home Screen icon.</p>
      <p>
        In Safari, tap Share, then Add to Home Screen. Open Nightshift from the new icon and tap Notify me
        again.
      </p>
    </>
  ) : (
    <p>This browser can’t show notifications here. Open the dashboard in Safari or Chrome.</p>
  )
}
