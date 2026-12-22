import { type Job, type Health } from './shared.ts'
const minute = 60000
// Dollars per server hour. Matches control/src/ledger.js.
export const hourly = 0.0752
export type Budget = {
  hours: number
  spent: number
  target: number
  remaining: number
  left: number
  reserved: number
}
export function plan(jobs: Job[], h: Health, idle: number, hold: number, now: number, working: boolean) {
  const times: number[] = []
  let unready = false
  if (!h.paused)
    for (const j of jobs) {
      if (!['Queued', 'Waiting'].includes(j.status)) continue
      if (j.check || j.implemented) {
        times.push(j.due)
        continue
      }
      const limits = j.team.filter((a) => h.available.includes(a)).map((a) => h.limits[a] || 0)
      if (limits.length) times.push(Math.max(j.due, Math.min(...limits)))
      else unready = true
    }
  const next = times.length ? Math.min(...times) : 0
  const deadline = Math.max(idle + 10 * minute, hold)
  const wake = next > now ? next : 0
  if (working || jobs.some((j) => j.status === 'Running'))
    return { reason: 'Task running', deadline: 0, wake, busy: true }
  if (times.length && next <= now + 10 * minute && h.worker)
    return { reason: 'Task due soon', deadline: 0, wake, busy: true }
  const reason =
    hold > now
      ? 'Keep Running'
      : h.paused
        ? 'Queue paused'
        : unready || !h.worker
          ? 'Worker unavailable'
          : wake
            ? 'Waiting for task or quota'
            : 'Idle'
  return { reason, deadline, wake, busy: false }
}
export class CloudPower {
  config: { url: string; worker: string; owner: string; diskChange?: number }
  idle = Date.now()
  hold = 0
  seen = 0
  stopping = false
  checking = false
  budget?: Budget
  error = ''
  ack: string[] = []
  constructor(config: CloudPower['config']) {
    this.config = config
  }
  async request(body: object) {
    const r = await fetch(this.config.url + '/power', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + this.config.worker, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    })
    if (!r.ok) throw Error('Cloud power service returned ' + r.status)
    return (await r.json()) as {
      budget: Budget
      queue: { id: string; options: any; prompt: string }[]
      accepted?: boolean
    }
  }
  touch() {
    this.idle = Date.now()
  }
  // Two minutes are enough to queue a follow-up. Starting the server or sending a task allows ten.
  finished() {
    this.idle = Date.now() - 8 * minute
  }
  // Someone has the dashboard on screen. This repeats while they look, so the two minutes start when they leave.
  present() {
    this.seen = Date.now()
    this.finished()
  }
  watching(now = Date.now()) {
    return now - this.seen < 15000
  }
  keep() {
    this.hold = Date.now() + 60 * minute
  }
}
