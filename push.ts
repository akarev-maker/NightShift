// Tells the owner's devices when work is finished, through each browser's own push service.
// Messages are encrypted for the device, so Apple and Google pass them on without reading them.
import { generateVAPIDKeys, sendNotification, type PushSubscription } from 'web-push'
import type { Job } from './shared.ts'
export type Device = PushSubscription
export type Keys = { publicKey: string; privateKey: string }
export type Note = { title: string; body: string; url: string }
export const newKeys = (): Keys => generateVAPIDKeys()
// One message when nothing else is about to run, or straight away when a task needs the owner.
export function announcement(j: Job, jobs: Job[], paused: boolean, finished: number, now = Date.now()) {
  const name = (j.title || j.prompt).slice(0, 140)
  if (j.status === 'Failed') return { title: 'Nightshift needs you', body: 'Stopped: ' + name }
  if (j.status === 'Paused') return { title: 'Nightshift needs you', body: 'Paused: ' + name }
  if (j.status !== 'Complete') return
  const more = jobs.some(
    (o) => o !== j && (o.status === 'Waiting' || (o.status === 'Queued' && o.due <= now)),
  )
  if (more && !paused) return
  return { title: finished > 1 ? finished + ' tasks finished' : 'Nightshift finished', body: name }
}
// Going to sleep with work that cannot start would look like nothing happened.
export function stranded(jobs: Job[], reason: string, now = Date.now()) {
  const n = jobs.filter((j) => ['Queued', 'Waiting'].includes(j.status) && j.due <= now).length
  if (reason !== 'Worker unavailable' || !n) return
  return {
    title: 'Nightshift needs you',
    body: (n > 1 ? n + ' tasks' : 'A task') + ' can’t start. An agent may need you to sign in again.',
  }
}
export function device(data: any): Device {
  const { endpoint, keys } = data ?? {}
  const text = (s: unknown, max: number) => typeof s === 'string' && s.length > 0 && s.length <= max
  if (
    !text(endpoint, 1000) ||
    !/^https:\/\//.test(endpoint) ||
    !text(keys?.p256dh, 200) ||
    !text(keys?.auth, 100)
  )
    throw Error('This browser did not give a usable notification address')
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }
}
// Returns the addresses that no longer exist, for example after the app was removed from a phone.
export async function push(devices: Device[], keys: Keys, note: Note) {
  const gone: string[] = []
  const options = {
    // Push services require a contact here. This one is a placeholder, so no personal address is sent.
    vapidDetails: { subject: 'mailto:nightshift@example.com', ...keys },
    TTL: 86400,
    urgency: 'high' as const,
    timeout: 10000,
  }
  await Promise.all(
    devices.map(async (d) => {
      for (let i = 1; i <= 3; i++)
        try {
          await sendNotification(d, JSON.stringify(note), options)
          return
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode
          if (code === 404 || code === 410) {
            gone.push(d.endpoint)
            return
          }
          console.log('Notification not delivered', code ?? (e as Error).message)
          if (i < 3) await new Promise((r) => setTimeout(r, i * 3000))
        }
    }),
  )
  return gone
}
