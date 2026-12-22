import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { collaborate, changes, docker, volume } from '../runner.ts'
import { defaults, agents } from '../shared.ts'
test('real Docker workspace survives simulated mid-run limit and yields a usable patch', async () => {
  const job = { id: randomUUID(), logs: [], prompt: 'add a line', ...defaults }
  const health = { available: agents, limits: {} }
  const signal = new AbortController().signal
  const log = (s) => job.logs.push(s)
  const command = (s) => docker(job, signal, log, ['bash', '-ec', s])
  try {
    await command(
      'git init -q; echo original > file.js; git add file.js; git -c user.email=a@a -c user.name=A commit -qm init; git tag astra-base',
    )
    let codex = 0
    const diff = () => changes(job.id)
    const done = await collaborate(
      job,
      health,
      async (a, p) => {
        if (a === 'claude') return command('echo first >> file.js; echo "usage limit reached" >&2; exit 1')
        if (a === 'agy') {
          assert.match(p, /Review only/)
          return command(
            'git diff --cached astra-base | grep -q +second && echo "file.js:2 needs a third line"',
          )
        }
        if (++codex === 1) {
          assert.match(p, /already started/)
          return command('grep -q first file.js; echo second >> file.js')
        }
        assert.match(p, /needs a third line/)
        return command('echo third >> file.js; echo "Title: Add three lines"')
      },
      log,
      diff,
    )
    assert.equal(done, true)
    assert.equal(job.lead, 'codex')
    assert.equal(job.title, 'Add three lines')
    assert.match((await diff()).toString(), /\+first\n\+second\n\+third/)
    assert.equal(codex, 2)
  } finally {
    execFileSync('docker', ['volume', 'rm', '-f', volume(job.id)])
  }
})
