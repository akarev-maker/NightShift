import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { probe, watchClaude } from '../runner.ts'
import type { Health } from '../shared.ts'
// Stands in for Docker, so each answer the Antigravity CLI really gives can be replayed.
const dir = mkdtempSync(join(tmpdir(), 'astra-probe-'))
const path = process.env.PATH
before(() => {
  writeFileSync(
    join(dir, 'docker'),
    `#!/bin/sh
case "$*" in
*"agy login --status") [ -z "$AGY_LOGIN" ] || { echo "$AGY_LOGIN" >&2; exit 1; } ;;
*"agy usage --json") [ -n "$AGY_USAGE" ] || { echo "UNAVAILABLE (code 503)" >&2; exit 1; }; echo "$AGY_USAGE" ;;
*"image inspect"*) ;;
*astra-claude:*expiresAt*/usage*) [ -n "$CLAUDE_USAGE" ] || exit 1; printf '%b' "$CLAUDE_USAGE" ;;
*) exit 1 ;;
esac
`,
    { mode: 0o755 },
  )
  process.env.PATH = dir + ':' + path
})
after(() => {
  process.env.PATH = path
  delete process.env.AGY_LOGIN
  delete process.env.AGY_USAGE
  delete process.env.CLAUDE_USAGE
  rmSync(dir, { recursive: true })
})
async function check(login: string, usage: string, h: Partial<Health> = {}) {
  process.env.AGY_LOGIN = login
  process.env.AGY_USAGE = usage
  const health = { available: [], limits: {}, ...h } as unknown as Health
  await probe(health)
  return health
}
const reset = '2026-12-23T22:43:02Z'
const usage = (left: number) =>
  JSON.stringify({
    command: {
      data: { groups: [{ buckets: [{ window: 'weekly', remaining_fraction: left, reset_time: reset }] }] },
    },
  })
test('Antigravity stays signed in when Google cannot report its usage', async () => {
  const old = [{ label: 'Weekly', left: 40, reset: 1 }]
  for (const answer of ['', 'not json', '{}']) {
    const h = await check('', answer, { windows: { agy: old }, remaining: 40 })
    assert.deepEqual(h.available, ['agy'], answer)
    // An old number would look current.
    assert.deepEqual(h.windows!.agy, [])
    assert.equal(h.remaining, undefined)
  }
})
test('Antigravity stays signed in when Google cannot be reached to confirm the login', async () => {
  const h = await check(
    'Error: could not verify saved credentials: Post "https://oauth2.googleapis.com/token": network is unreachable',
    '',
  )
  assert.deepEqual(h.available, ['agy'])
})
test('a missing or revoked Antigravity login still shows as signed out', async () => {
  for (const e of [
    "Error: not signed in; run 'agy login' to sign in",
    'Error: could not verify saved credentials: oauth2: "invalid_grant" "Token has been expired or revoked."',
    'docker: something else broke',
  ])
    assert.deepEqual((await check(e, usage(0.5))).available, [], e)
})
test('Antigravity usage is read, and an empty window rests it until the reset', async () => {
  const h = await check('', usage(0.5))
  assert.equal(h.remaining, 50)
  assert.deepEqual(h.limits, {})
  assert.deepEqual(h.windows!.agy, [{ label: 'Weekly', left: 50, reset: Date.parse(reset) }])
  assert.equal((await check('', usage(0))).limits.agy, Date.parse(reset))
})
// While Claude works, its usage is read next to it from the same login.
const screen = (session: number, week: number) =>
  `Current session\\r\\n ${session}% used\\r\\n Resets 12:10am (UTC)\\r\\n` +
  `Current week (all models)\\r\\n ${week}% used\\r\\n Resets 12:10am (UTC)\\r\\n`
const claude = (left: number) => ({ claude: [{ label: '5 hours', left, reset: 0 }] })
test('Claude usage goes down while a task runs, and an empty window is remembered', async () => {
  const h = { available: ['claude'], limits: {}, windows: claude(100) } as unknown as Health
  process.env.CLAUDE_USAGE = screen(18, 2)
  await watchClaude(h)
  assert.deepEqual(
    h.windows!.claude!.map((w) => w.left),
    [82, 98],
  )
  assert.deepEqual(h.limits, {})
  process.env.CLAUDE_USAGE = screen(100, 20)
  await watchClaude(h)
  assert.ok(h.limits.claude! > Date.now())
})
test('a reading that fails during a task keeps the last one and the sign-in', async () => {
  const h = { available: ['claude'], limits: {}, windows: claude(60) } as unknown as Health
  process.env.CLAUDE_USAGE = ''
  await watchClaude(h)
  assert.deepEqual(h.windows, claude(60))
  assert.deepEqual(h.available, ['claude'])
})
