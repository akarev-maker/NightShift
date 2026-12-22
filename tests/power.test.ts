import test from 'node:test'
import assert from 'node:assert/strict'
import { plan, CloudPower } from '../power.ts'
import { agents, defaults, type Job, type Health } from '../shared.ts'
const now = Date.now(),
  hour = 3600000
const h = { available: [...agents], worker: true, limits: {}, paused: false } as Health
const j = { ...defaults, status: 'Queued', due: now } as Job
test('ten idle minutes, keep running extension and active task protection', () => {
  assert.equal(plan([], h, now, 0, now, false).deadline, now + 600000)
  assert.equal(plan([], h, now, now + hour, now, false).deadline, now + hour)
  assert.ok(plan([], h, now, 0, now, true).busy)
  assert.ok(plan([j], h, now, 0, now, false).busy)
  assert.equal(plan([j], { ...h, paused: true }, now, 0, now, false).wake, 0)
  const state = new CloudPower({ url: '', worker: '', owner: '' })
  state.keep()
  assert.ok(state.hold >= now + hour)
})
test('blocked work sleeps until first usable reset or due time, with no early wake for disabled agents', () => {
  const blocked = { ...h, limits: { claude: now + hour, codex: now + 2 * hour, agy: now + 3 * hour } }
  const p = plan([j], blocked, now, 0, now, false)
  assert.equal(p.wake, now + hour)
  assert.equal(p.deadline, now + 600000)
  assert.equal(plan([{ ...j, team: ['codex'] }], blocked, now, 0, now, false).wake, now + hour * 2)
  assert.equal(plan([{ ...j, due: now + 4 * hour }], blocked, now, 0, now, false).wake, now + 4 * hour)
  assert.ok(plan([{ ...j, check: true }], blocked, now, 0, now, false).busy)
  assert.ok(plan([j], { ...blocked, limits: { claude: now + hour } }, now, 0, now, false).busy)
})
test('sleeps two minutes after a task or a visit, ten after starting, and later if asked to stay on', () => {
  const minute = 60000,
    state = new CloudPower({ url: '', worker: '', owner: '' })
  const left = () => {
    const t = Date.now()
    return Math.round((plan([], h, state.idle, state.hold, t, false).deadline - t) / minute)
  }
  assert.equal(left(), 10)
  state.present()
  assert.equal(left(), 2)
  state.touch()
  state.finished()
  assert.equal(left(), 2)
  state.touch()
  assert.equal(left(), 10)
  state.keep()
  state.finished()
  state.present()
  assert.equal(left(), 60)
})
