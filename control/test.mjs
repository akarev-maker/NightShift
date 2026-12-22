import test from 'node:test'
import assert from 'node:assert/strict'
import { meter, initial, record, silent, cutOff } from './src/ledger.js'
import { breakdown } from '../powerView.ts'
test('budget counts wall time once across month boundaries, deallocation and reboot', () => {
  const s = initial(),
    t = Date.parse('2027-02-01T02:00Z'),
    hour = 3600000
  s.runs = [[t - 3 * hour]]
  assert.equal(meter(s, t).hours, 2)
  record(s, 'deallocated', t)
  assert.equal(meter(s, t + hour).hours, 2)
  record(s, 'running', t + hour)
  record(s, 'running', t + hour + 1)
  assert.equal(meter(s, t + 2 * hour).hours, 3)
  assert.equal(meter(s, t + 200 * hour).left, 0)
  s.diskChange = t - 3 * hour
  assert.ok(Math.abs(meter(s, t).reserved - (1.536 + 0.35 + 28 * 24 * 0.005)) < 0.0001)
})
test('dashboard cost rows add up to the limit and agree with this ledger', () => {
  const s = initial(),
    t = Date.parse('2026-12-24T00:00Z')
  const b = meter(s, t),
    { rows } = breakdown(b, t)
  assert.ok(Math.abs(rows.reduce((n, [, v]) => n + v, 0) - b.target) < 0.005)
  assert.ok(Math.abs(rows[0][1] + rows[1][1] - b.spent) < 0.005)
  assert.ok(Math.abs(rows[3][1] / 0.0752 - b.left) < 0.01)
})
test('a server that stops reporting is turned off, but never while it is starting or in touch', () => {
  const minute = 60000,
    t = Date.parse('2027-01-05T03:00Z'),
    s = { runs: [[t]], last: 0 }
  assert.equal(silent(s, t + 29 * minute), false)
  assert.equal(silent(s, t + 31 * minute), true)
  s.last = t + 20 * minute
  assert.equal(silent(s, t + 31 * minute), false)
  assert.equal(silent(s, t + 51 * minute), true)
})
test('only a task cut off by the 7 AM shutdown starts the server again', () => {
  const at = (time, busy = true) => cutOff({ busy, last: Date.parse(time) })
  assert.equal(at('2027-01-05T12:00:20Z'), true)
  assert.equal(at('2027-01-05T11:59:40Z'), true)
  // Daylight saving time moves the same local hour.
  assert.equal(at('2027-07-05T11:00:20Z'), true)
  assert.equal(at('2027-07-05T12:00:20Z'), false)
  assert.equal(at('2027-01-05T12:00:20Z', false), false)
  // Stopped by hand at another time of day. That was a choice.
  assert.equal(at('2027-01-05T20:00:00Z'), false)
})
