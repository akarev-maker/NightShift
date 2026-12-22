import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { collaborate, docker, volume } from '../runner.ts'
import { defaults, agents } from '../shared.ts'
test('real Docker workspace survives simulated mid-run limit and yields a usable patch', async () => {
  const job = { id: randomUUID(), logs: [], prompt: 'add a line', ...defaults }
  const health = { available: agents, limits: {} }
  const signal = new AbortController().signal
  const log = (s) => job.logs.push(s)
  const command = (s) => docker(job, signal, log, ['bash', '-ec', s])
  try {
    await command(
      'git init -q; echo original > file; git add file; git -c user.email=a@a -c user.name=A commit -qm init; git tag astra-base',
    )
    let claude = 0,
      codex = 0,
      agy = 0
    const done = await collaborate(
      job,
      health,
      async (a, p) => {
        if (a === 'claude') {
          if (++claude === 1) return '{"codex":"add first","agy":"verify"}'
          return command('echo second >> file; echo "usage limit reached" >&2; exit 1')
        }
        if (a === 'codex') {
          if (++codex === 1) {
            assert.match(p, /add first/)
            return command('echo first >> file')
          }
          if (codex === 2) {
            assert.match(p, /Previous lead stopped/)
            return '{"agy":"verify second"}'
          }
          return command('grep -q second file; echo third >> file')
        }
        return command('grep -q ' + (++agy === 1 ? 'first' : 'second') + ' file')
      },
      log,
    )
    assert.equal(done, true)
    assert.equal(job.lead, 'codex')
    const patch = await command('git add -A && git diff --cached --binary --no-ext-diff astra-base')
    assert.match(patch, /\+first\n\+second\n\+third/)
    assert.equal(agy, 2)
  } finally {
    execFileSync('docker', ['volume', 'rm', '-f', volume(job.id)])
  }
})
