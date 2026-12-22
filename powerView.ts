// Turns the server's power state into the words and numbers shown on the dashboard.
import { hourly, type Budget } from './power.ts'
export type Power = {
  reason: string
  now: number
  deadline: number
  wake: number
  busy: boolean
  held: boolean
  watching: boolean
  stopping: boolean
  error: string
  budget?: Budget
}
const minute = 60000
// The server stays on while someone is looking. A page left open and untouched stops counting.
export const looking = (visible: boolean, touched: number, now: number) =>
  visible && now - touched < 10 * minute
export const clock = (t: number, now: number) => {
  const time = new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const midnight = new Date(now)
  midnight.setHours(24, 0, 0, 0)
  if (t < midnight.getTime()) return time
  midnight.setDate(midnight.getDate() + 1)
  if (t < midnight.getTime()) return 'tomorrow at ' + time
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' at ' + time
}
export const money = (n: number) => '$' + n.toFixed(2)
// "up" is how high the moon sits: 1 while the server is staying on, 0 once it is asleep.
export function describe(p: Power, now: number, offline: boolean) {
  if (offline)
    return {
      title: 'Can’t reach the server',
      detail: 'It may be asleep, or this device may be offline.',
      up: 0,
    }
  if (p.stopping)
    return { title: 'Shutting down', detail: 'Your files, history and settings are saved.', up: 0 }
  if (p.busy && p.reason === 'Task due soon')
    return {
      title: 'On for your next task',
      detail: p.wake ? 'It starts at ' + clock(p.wake, now) + '.' : 'It’s about to start.',
      up: 1,
    }
  if (p.busy)
    return {
      title: 'On while a task runs',
      detail: 'Sleeps 2 minutes after the last one finishes.',
      up: 1,
    }
  const left = Math.max(0, p.deadline - now)
  const time = clock(p.deadline, now)
  if (p.held)
    return {
      title: 'On until ' + time,
      detail: 'Then it sleeps, unless a task is running.',
      up: Math.min(1, left / (60 * minute)),
    }
  if (p.watching)
    return { title: 'On while you’re here', detail: 'Sleeps 2 minutes after you leave this page.', up: 1 }
  const s = Math.ceil(left / 1000)
  return {
    title: 'Sleeps in ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'),
    detail:
      'That’s at ' + time + '.' + (p.reason === 'Budget reached' ? '' : ' Tap anywhere to keep it on.'),
    up: Math.min(1, left / (10 * minute)),
  }
}
export type Recent = { id: string; title: string; status: string; url?: string; shot?: boolean }
// What the always-on service knows about the server.
export type Remote = {
  status?: string
  online: boolean
  queued: number
  wake?: number
  budget: Budget
  recent?: Recent[]
}
export function remoteView({ status, online, wake = 0 }: Remote, now: number) {
  if (online)
    return {
      off: false,
      title: 'The server is on',
      detail:
        'This device can’t reach it. On a phone, check that Tailscale is connected. On the Mac, open Nightshift.command.',
    }
  if (status === 'deallocated' || status === 'stopped')
    return {
      off: true,
      title: 'The server is asleep',
      detail:
        wake > now
          ? 'It wakes up for your next task, ' + clock(wake, now) + '.'
          : 'It costs nothing to run right now.',
    }
  if (status === 'deallocating' || status === 'stopping')
    return { off: false, title: 'Going to sleep', detail: 'You can wake it again in a minute or two.' }
  return {
    off: false,
    title: 'Waking up',
    detail: 'This takes a minute or two. The dashboard opens by itself, or you can close the app.',
  }
}
// Why queued work would not start, when there is something to do about it.
export function blocked(p: Power) {
  if (p.reason === 'Queue paused') return 'The queue is paused, so tasks won’t start.'
  if (p.reason === 'Worker unavailable') return 'Tasks can’t start yet. Check your sign-ins in Settings.'
  return ''
}
// Every dollar of the monthly limit, in rows that add up to it.
export function breakdown(b: Budget, now: number) {
  const running = b.hours * hourly
  const soFar = Math.max(0, b.spent - running)
  const d = new Date(now)
  const reset = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1)
  const free = Math.max(0, b.target - b.reserved - running)
  return {
    out: b.left <= 0 || b.remaining <= 0,
    low: b.left < 5,
    used: Math.min(100, (100 * b.hours) / (b.hours + b.left || 1)),
    headline:
      b.remaining <= 0
        ? 'Azure credits are used up'
        : b.left <= 0
          ? 'Monthly limit reached'
          : b.left >= (reset - now) / 3600000
            ? 'Enough server time for the rest of the month'
            : (b.left < 10 ? b.left.toFixed(1) : Math.floor(b.left)) + ' server hours left this month',
    reset,
    rows: [
      ['Server time, ' + b.hours.toFixed(1) + ' hours', running],
      ['Disk and network so far', soFar],
      ['Disk and network for the rest of the month', Math.max(0, b.reserved - soFar)],
      ['Left for server time', free],
    ] as [string, number][],
  }
}
