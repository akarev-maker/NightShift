import test from 'node:test'
import assert from 'node:assert/strict'
import { announcement, stranded } from '../push.ts'
import { defaults, type Job } from '../shared.ts'
const now = Date.now()
const job = (fields: Partial<Job>) => ({ ...defaults, prompt: 'continue', due: now, ...fields }) as Job
const done = job({ status: 'Complete', title: 'Draw the crow' })
test('the last task to finish is announced by name', () => {
  assert.deepEqual(announcement(done, [done], false, 1, now), {
    title: 'Nightshift finished',
    body: 'Draw the crow',
  })
  assert.equal(announcement(done, [done], false, 5, now)?.title, '5 tasks finished')
})
test('nothing is announced while more work is about to run or waiting for usage', () => {
  for (const next of [job({ status: 'Queued' }), job({ status: 'Waiting', due: now + 3600000 })])
    assert.equal(announcement(done, [next, done], false, 1, now), undefined)
})
test('work that will not run soon does not hold the announcement back', () => {
  assert.ok(announcement(done, [job({ status: 'Queued', due: now + 3600000 }), done], false, 1, now))
  assert.ok(announcement(done, [job({ status: 'Paused' }), done], false, 1, now))
  assert.ok(announcement(done, [job({ status: 'Queued' }), done], true, 1, now), 'The queue is paused')
})
test('a task that needs the owner is announced at once, and a cancelled one never', () => {
  const failed = job({ status: 'Failed' })
  assert.deepEqual(announcement(failed, [job({ status: 'Queued' }), failed], false, 0, now), {
    title: 'Nightshift needs you',
    body: 'Stopped: continue',
  })
  assert.equal(announcement(job({ status: 'Paused' }), [], false, 0, now)?.body, 'Paused: continue')
  for (const status of ['Cancelled', 'Waiting', 'Queued'] as const)
    assert.equal(announcement(job({ status }), [], false, 0, now), undefined)
})
test('going to sleep with work that cannot start tells the owner', () => {
  const job = { status: 'Queued', due: 1 } as Job
  assert.equal(stranded([job], 'Idle', 2), undefined)
  assert.equal(stranded([], 'Worker unavailable', 2), undefined)
  assert.equal(stranded([{ ...job, due: 9 }], 'Worker unavailable', 2), undefined)
  assert.match(stranded([job], 'Worker unavailable', 2)!.body, /^A task can’t start/)
  assert.match(stranded([job, job], 'Worker unavailable', 2)!.body, /^2 tasks can’t start/)
})
