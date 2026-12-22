import test from 'node:test'
import assert from 'node:assert/strict'
import { agents, defaults, route, type Health, type Job, type Agent } from '../shared.ts'
import { collaborate, cli } from '../runner.ts'
function setup() {
  const h: Health = {
    worker: true,
    available: [...agents],
    limits: {},
    paused: false,
    project: 'Test',
    ref: 'abc',
    branch: 'main',
  }
  const job: Job = {
    ...defaults,
    id: '1',
    created: 1,
    due: 1,
    prompt: 'repair',
    ref: 'abc',
    status: 'Running',
    logs: [],
  }
  const calls: Agent[] = []
  const run = (fn: (a: Agent, p: string) => string) =>
    collaborate(
      job,
      h,
      async (a, p) => {
        calls.push(a)
        return fn(a, p)
      },
      (s) => job.logs.push(s),
    )
  return { h, job, calls, run }
}
test('all eight combinations preserve lead order', async () => {
  for (let mask = 0; mask < 8; mask++) {
    const { h, job, calls, run } = setup()
    const available = agents.filter((a, i) => mask & (1 << i))
    h.available = [...available].reverse()
    assert.equal(await run(() => ''), !!available.length)
    assert.deepEqual(calls, available.length > 1 ? [...available, available[0]] : available)
    assert.equal(job.lead, available[0])
  }
})
test('handoff after building retains context and skips exhausted agents', async () => {
  const { h, calls, run } = setup()
  let n = 0
  await run((a, p) => {
    if (a === 'claude' && n++ === 0) return JSON.stringify({ codex: 'run regression', agy: 'check mobile' })
    if (a === 'claude') throw Error('usage limit reached')
    if (a === 'codex' && n === 1) assert.match(p, /run regression/)
    if (a === 'codex' && n === 2) {
      assert.match(p, /Previous lead stopped/)
      throw Error('quota exceeded')
    }
    return 'done'
  })
  assert.deepEqual(calls, ['claude', 'codex', 'agy', 'claude', 'codex', 'agy'])
  assert.deepEqual(route(defaults, h), ['agy'])
  assert.deepEqual(route(defaults, h, Date.now() + 3600000), agents)
})
test('exhausted team parks, ordinary errors and cancellation never cascade', async () => {
  const all = setup()
  assert.equal(
    await all.run(() => {
      throw Error('rate limit')
    }),
    false,
  )
  for (const e of ['cancelled', 'login expired', 'test failed']) {
    const { calls, run } = setup()
    await assert.rejects(
      run(() => {
        throw Error(e)
      }),
    )
    assert.deepEqual(calls, ['claude'])
  }
})
test('model and prompt stay separate from execution flags', () => {
  for (const a of agents) {
    let cmd = cli(a, 'x', 'hello; exit 1')
    assert.equal(cmd.at(-1), 'hello; exit 1')
    assert.equal(cmd[cmd.indexOf('--model') + 1], 'x')
    assert.ok(cmd.some((o) => o.startsWith('--dangerously-')))
  }
})
test('a helper hitting quota leaves the lead in control', async () => {
  const { job, h, run, calls } = setup()
  assert.equal(
    await run((a) => {
      if (a === 'codex') throw Error('usage limit')
      return 'report'
    }),
    true,
  )
  assert.equal(job.lead, 'claude')
  assert.ok(h.limits.codex)
  assert.equal(job.summary, 'report')
  assert.deepEqual(calls, ['claude', 'codex', 'agy', 'claude'])
})
test('disabled agents cannot be assigned work, including fallback', async () => {
  const { job, run, calls } = setup()
  job.team = ['agy']
  await run(() => 'done')
  assert.deepEqual(calls, ['agy'])
})

import { parseClaudeUsage } from '../claudeUsage.ts'
test('Claude usage separates weekly from session, tolerates redraws and UTC rollover', () => {
  const now = Date.parse('2026-12-31T23:59:00Z')
  const sample =
    'Current session 5% used Resets 12:10am (UTC) Current week (all models) 86%used Resets Jan 2, 10am (UTC)'
  assert.deepEqual(parseClaudeUsage(sample + ' session 6% used Current week (all models) 87% used', now), [
    { label: '5 hours', left: 94, reset: Date.parse('2027-01-01T00:10:00Z') },
    { label: 'Weekly', left: 13, reset: Date.parse('2027-01-02T10:00:00Z') },
  ])
  assert.deepEqual(parseClaudeUsage('Signed in, 12% used', now), [])
})
test('effort reaches the correct provider without mixing model and flags', () => {
  assert.deepEqual(cli('codex', 'default', 'task', 'xhigh').slice(-3), [
    '-c',
    'model_reasoning_effort="xhigh"',
    'task',
  ])
  assert.deepEqual(cli('claude', 'opus', 'task', 'max').slice(-4), ['--effort', 'max', '-p', 'task'])
  assert.deepEqual(cli('agy', 'gemini-helium-high', 'task', 'medium').slice(-3), [
    'gemini-helium-medium',
    '-p',
    'task',
  ])
  assert.ok(!cli('claude', 'haiku', 'task').includes('--effort'))
})
