import test from 'node:test'
import assert from 'node:assert/strict'
import { describe, breakdown, blocked, clock, looking, remoteView, type Power } from '../powerView.ts'
import { CloudPower } from '../power.ts'
const now = new Date(2026, 11, 21, 21, 42).getTime(),
  minute = 60000
const p: Power = {
  reason: 'Idle',
  now,
  deadline: now + 10 * minute,
  wake: 0,
  busy: false,
  held: false,
  watching: false,
  stopping: false,
  error: '',
}
test('the title always says when the server will sleep', () => {
  assert.equal(describe({ ...p, deadline: now + 9 * minute + 42000 }, now, false).title, 'Sleeps in 9:42')
  assert.equal(describe({ ...p, deadline: now - 5000 }, now, false).title, 'Sleeps in 0:00')
  assert.match(
    describe({ ...p, held: true, deadline: now + 58 * minute }, now, false).title,
    /^On until 10:40/,
  )
  assert.equal(describe({ ...p, watching: true }, now, false).title, 'On while you’re here')
  assert.match(describe({ ...p, watching: true }, now, false).detail, /^Sleeps 2 minutes after you leave/)
  assert.equal(
    describe({ ...p, busy: true, reason: 'Task running' }, now, false).title,
    'On while a task runs',
  )
  assert.match(
    describe({ ...p, busy: true, reason: 'Task due soon', wake: now + 8 * minute }, now, false).detail,
    /9:50/,
  )
  // Losing the connection or shutting down wins over whatever was last reported.
  assert.match(describe({ ...p, watching: true }, now, true).title, /reach/)
  assert.equal(describe({ ...p, watching: true, stopping: true }, now, false).title, 'Shutting down')
})
test('the moon sinks as the timer runs out', () => {
  assert.equal(describe({ ...p, deadline: now + 5 * minute }, now, false).up, 0.5)
  assert.equal(describe({ ...p, held: true, deadline: now + 30 * minute }, now, false).up, 0.5)
  assert.equal(describe(p, now, true).up, 0)
})
test('wake times name the day once it is no longer today', () => {
  assert.doesNotMatch(clock(now + 60 * minute, now), /tomorrow/)
  assert.match(clock(now + 6 * 60 * minute, now), /^tomorrow at 3:42/)
  assert.match(clock(now + 72 * 60 * minute, now), /^Dec 24 at/)
})
test('blocked queues say what to do and healthy ones stay quiet', () => {
  assert.match(blocked({ ...p, reason: 'Worker unavailable' }), /Settings/)
  assert.equal(blocked(p), '')
})
test('budget headline covers plenty, low, reached and out of credit', () => {
  const b = { hours: 10, spent: 1, target: 7.5, reserved: 1.8, remaining: 90, left: 74.9 }
  const early = Date.parse('2026-12-10T00:00Z')
  assert.equal(breakdown(b, early).headline, '74 server hours left this month')
  assert.equal(breakdown({ ...b, left: 4.26 }, early).headline, '4.3 server hours left this month')
  assert.ok(breakdown({ ...b, left: 4.26 }, early).low)
  assert.match(breakdown(b, Date.parse('2026-12-30T00:00Z')).headline, /rest of the month/)
  assert.equal(breakdown({ ...b, left: 0 }, early).headline, 'Monthly limit reached')
  assert.match(breakdown({ ...b, remaining: 0 }, early).headline, /credits/)
})
test('an open page stops counting after ten untouched minutes, or as soon as it is hidden', () => {
  assert.equal(looking(true, now - 9 * minute, now), true)
  assert.equal(looking(true, now - 10 * minute, now), false)
  assert.equal(looking(false, now, now), false)
})
test('viewing the dashboard counts as activity only while it keeps reporting in', () => {
  const power = new CloudPower({ url: '', worker: '', owner: '' })
  assert.equal(power.watching(), false)
  power.idle = 0
  power.present()
  assert.ok(power.idle > 0 && power.watching())
  assert.equal(power.watching(Date.now() + 16000), false)
})
test('without the server, the app says what it is doing and when it can be woken', () => {
  const budget = { hours: 1, spent: 1, target: 7.5, reserved: 2, remaining: 90, left: 70 }
  const view = (status: string, more = {}) =>
    remoteView({ status, online: false, queued: 0, budget, ...more }, now)
  assert.deepEqual([view('deallocated').off, view('deallocated').title], [true, 'The server is asleep'])
  assert.match(view('deallocated', { wake: now + 60 * minute }).detail, /wakes up .*10:42/)
  // It cannot be started while it is still stopping, and it is already on its way when starting.
  for (const [status, title] of [
    ['deallocating', 'Going to sleep'],
    ['starting', 'Waking up'],
    ['running', 'Waking up'],
  ])
    assert.deepEqual([view(status).off, view(status).title], [false, title])
  assert.match(view('running', { online: true }).detail, /Tailscale/)
})
