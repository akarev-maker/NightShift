import test from 'node:test'
import assert from 'node:assert/strict'
import {
  agents,
  choices,
  defaults,
  levels,
  pieces,
  suited,
  route,
  type Health,
  type Job,
  type Agent,
} from '../shared.ts'
import { claudeStep, collaborate, cli, needsReview, quota } from '../runner.ts'
const code = Buffer.from('diff --git a/src/a.ts b/src/a.ts\n+1\n')
function setup(diff = code) {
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
      async () => diff,
    )
  return { h, job, calls, run }
}
const review = (p: string) => p.includes('Review only')
test('the first available agent builds and a different one reviews, in every combination', async () => {
  for (let mask = 0; mask < 8; mask++) {
    const { h, job, calls, run } = setup()
    const available = agents.filter((a, i) => mask & (1 << i))
    h.available = [...available].reverse()
    assert.equal(await run((a, p) => (review(p) ? 'NO FINDINGS' : 'done')), !!available.length)
    assert.deepEqual(calls, available.slice(0, 2))
    assert.equal(job.lead, available[0])
  }
})
test('a clean review costs no third chat, and findings go back to the builder once', async () => {
  const { job, calls, run } = setup()
  let fix = ''
  await run((a, p) => {
    if (review(p)) return 'src/a.ts:1 crashes on an empty field'
    if (p.includes('possible problems')) fix = p
    return 'Built it.\nTitle: Add rain (night 5)'
  })
  assert.deepEqual(calls, ['claude', 'codex', 'claude'])
  assert.match(fix, /crashes on an empty field/)
  assert.equal(job.findings, undefined)
  assert.equal(job.title, 'Add rain (night 5)')
  assert.equal(job.summary, 'Built it.')
})
test('documentation and empty changes are not reviewed', async () => {
  for (const diff of [
    Buffer.alloc(0),
    Buffer.from('diff --git a/docs/progress.md b/docs/progress.md\n+1\n'),
  ]) {
    const { calls, run } = setup(diff)
    await run(() => 'done')
    assert.deepEqual(calls, ['claude'])
  }
  assert.ok(needsReview(Buffer.concat([Buffer.from('diff --git a/a.md b/a.md\n'), code])))
})
test('a limit while building hands the files to the next agent with the log', async () => {
  const { h, job, calls, run } = setup()
  await run((a, p) => {
    if (a === 'claude') throw Error('usage limit reached')
    if (a === 'codex') assert.match(p, /already started[^]*reached a limit/)
    return review(p) ? 'NO FINDINGS' : 'done'
  })
  assert.deepEqual(calls, ['claude', 'codex', 'agy'])
  assert.equal(job.lead, 'codex')
  assert.deepEqual(route(defaults, h), ['codex', 'agy'])
  assert.deepEqual(route(defaults, h, Date.now() + 3600000), agents)
})
test('a pause during the fix resumes at the fix, without building or reviewing again', async () => {
  const { h, job, calls, run } = setup()
  h.available = ['claude', 'codex']
  let limited = true
  const step = (a: Agent, p: string) => {
    if (review(p)) return 'src/a.ts:1 is wrong'
    if (p.includes('possible problems') && limited) throw Error('usage limit')
    return 'done'
  }
  assert.equal(await run(step), false)
  assert.ok(job.findings)
  limited = false
  h.limits = {}
  calls.length = 0
  assert.equal(await run(step), true)
  assert.deepEqual(calls, ['claude'])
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
test('a reviewer that is limited or broken never loses the finished work', async () => {
  const limited = setup()
  assert.equal(
    await limited.run((a) => {
      if (a === 'codex') throw Error('usage limit')
      return a === 'agy' ? 'NO FINDINGS' : 'report'
    }),
    true,
  )
  assert.equal(limited.job.lead, 'claude')
  assert.ok(limited.h.limits.codex)
  assert.equal(limited.job.summary, 'report')
  assert.deepEqual(limited.calls, ['claude', 'codex', 'agy'])
  const broken = setup()
  assert.equal(
    await broken.run((a) => {
      if (a === 'codex') throw Error('login expired')
      return 'report'
    }),
    true,
  )
  assert.deepEqual(broken.calls, ['claude', 'codex'])
})
test('continue counts pieces and ordinary prompts are left alone', () => {
  for (const [text, n] of [
    ['continue', 1],
    ['Continue.', 1],
    ['continue 5', 5],
    ['continue x3', 3],
    ['Keep going 2 times', 2],
    ['continue 99', 10],
    ['continue the relay station', 0],
    ['fix night 5', 0],
  ] as const)
    assert.equal(pieces(text), n, text)
})
test('disabled agents cannot be assigned work, including fallback', async () => {
  const { job, run, calls } = setup()
  job.team = ['agy']
  await run(() => 'done')
  assert.deepEqual(calls, ['agy'])
})

import { parseClaudeUsage } from '../claudeUsage.ts'
// The usage screen as Claude draws it: styled text placed with cursor moves.
const usageScreen = (session: string, week: string) =>
  '\x1b[?1049h\x1b[2J\x1b[H\x1b[1mSettings\x1b[m' +
  `\x1b[10;3H\x1b[1mCurrent session\x1b[m\r\x1b[B  ████▌\x1b[54G${session}% used` +
  '\r\x1b[B  Resets 12:10am (UTC) · \x1b[25G2h 40m of 5h' +
  `\x1b[14;3HCurrent week (all models)\r\x1b[B  ████████\x1b[54G${week}% used` +
  '\r\x1b[B  Resets Jan 2, 10am (UTC) · day 7 of 7' +
  '\x1b[18;3HCurrent week (Fable)\r\x1b[B  █\x1b[54G3% used\r\x1b[B  Resets Jan 2, 10am (UTC)'
test('Claude usage reads the 5 hour and weekly windows, with resets across midnight UTC', () => {
  const now = Date.parse('2026-12-31T23:59:00Z')
  assert.deepEqual(parseClaudeUsage(usageScreen('5', '86'), now), [
    { label: '5 hours', left: 95, reset: Date.parse('2027-01-01T00:10:00Z') },
    { label: 'Weekly', left: 14, reset: Date.parse('2027-01-02T10:00:00Z') },
  ])
  assert.deepEqual(parseClaudeUsage('Signed in, 12% used', now), [])
  assert.deepEqual(
    parseClaudeUsage('\x1b[2J\x1b[10;3HCurrent session\x1b[12;3HLoading usage data', now),
    [],
  )
})
test('Claude usage follows a redraw that only replaces the digits that changed', () => {
  const left = (raw: string) => parseClaudeUsage(raw).map((w) => w.left)
  const first = usageScreen('43', '91')
  assert.deepEqual(left(first + '\x1b[11;54H44'), [56, 9])
  assert.deepEqual(left(first + '\x1b[11;55H4\x1b[15;55H2'), [56, 8])
  assert.deepEqual(left(first + '\x1b[11;54H100% used\x1b[K'), [0, 9])
  assert.deepEqual(left(usageScreen('100', '91') + '\x1b[11;54H0% used\x1b[K'), [100, 9])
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
test('the limit messages each CLI really prints hand the work over', () => {
  for (const message of [
    "You've hit your limit · resets 8pm",
    "You've hit your session limit · resets 3:45pm",
    "You've hit your weekly limit · resets Mon 12:00am",
    "You've hit your Opus limit · resets 3:45pm",
    "You've reached your Fable limit for this week.",
    "You've hit your usage limit.",
    "You've reached your quota limit. Resets 5pm.",
    'You have exhausted your quota on this model.',
    'individual quota reached',
  ])
    assert.ok(quota(message), message)
  for (const message of [
    'Error: expected the speed limit to be 8',
    'npm error code ELIFECYCLE',
    'Reached the end of your list. The time limit is 45 seconds.',
  ])
    assert.ok(!quota(message), message)
})
test('an agent that is almost out of usage goes last, until its window resets', async () => {
  const { h, calls, run } = setup()
  const now = Date.now()
  const window = (label: string, left: number, reset = now + 3600000) => [{ label, left, reset }]
  h.windows = { claude: window('5 hours', 6) }
  assert.deepEqual(route(defaults, h), ['codex', 'agy', 'claude'])
  await run((a, p) => (review(p) ? 'NO FINDINGS' : 'done'))
  assert.deepEqual(calls, ['codex', 'agy'])
  h.windows = { claude: window('5 hours', 6, now - 1000) }
  assert.deepEqual(route(defaults, h), agents)
  // A few percent of a week is still several tasks.
  h.windows = { claude: window('Weekly', 6) }
  assert.deepEqual(route(defaults, h), agents)
  h.windows = { claude: window('Weekly', 2) }
  assert.deepEqual(route(defaults, h), ['codex', 'agy', 'claude'])
  // Being low never leaves a task without an agent.
  h.available = ['claude']
  assert.deepEqual(route(defaults, h), ['claude'])
})
test('every agent offers medium, high and extra high, where its model has them', () => {
  const { h } = setup()
  for (const m of ['opus', 'sonnet', 'fable', 'haiku']) assert.deepEqual(choices('claude', m, h), levels, m)
  assert.deepEqual(choices('claude', 'claude-haiku-4-5', h), [])
  assert.deepEqual(choices('agy', defaults.models.agy, h), levels)
  h.efforts = { 'gpt-6.3-astra': ['low', 'medium', 'high', 'xhigh', 'max'], small: ['low', 'medium'] }
  assert.deepEqual(choices('codex', defaults.models.codex, h), ['medium', 'high', 'xhigh'])
  assert.deepEqual(choices('codex', 'small', h), ['medium'])
  for (const a of agents) assert.ok(choices(a, defaults.models[a], h).includes(defaults.effort![a]!), a)
})
test('Claude steps become a readable log, and the last one is the answer', () => {
  const step = (e: object) => claudeStep(JSON.stringify(e))
  const says = (...content: object[]) => step({ type: 'assistant', message: { content } })
  assert.deepEqual(says({ type: 'text', text: 'Drawing the crow.' }), { log: 'Drawing the crow.' })
  assert.deepEqual(
    says(
      { type: 'thinking', thinking: 'private' },
      { type: 'tool_use', name: 'Edit', input: { file_path: '/work/src/crow.ts', old_string: 'a' } },
      {
        type: 'tool_use',
        name: 'Bash',
        input: { command: 'npx vitest run crow', description: 'Test the crow' },
      },
    ),
    { log: 'Edit · src/crow.ts\nBash · npx vitest run crow' },
  )
  assert.deepEqual(
    step({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } }),
    {},
  )
  assert.deepEqual(step({ type: 'result', is_error: false, result: 'Done' }), {
    answer: 'Done',
    failed: false,
  })
  const limit = step({ type: 'result', is_error: true, result: "You've hit your limit · resets 8pm" })
  assert.ok(limit.failed && quota(limit.answer!))
  assert.deepEqual(claudeStep('plain warning'), { log: 'plain warning' })
})
test('changing the model keeps the effort if it can, or takes the highest the model has', () => {
  const { h } = setup()
  h.efforts = { small: ['low', 'medium'] }
  assert.equal(suited('claude', 'fable', 'xhigh', h), 'xhigh')
  assert.equal(suited('codex', 'small', 'high', h), 'medium')
  assert.equal(suited('claude', 'claude-haiku-4-5', 'high', h), '')
})
