// End to end: real server, real worker containers and a local stand-in for GitHub.
// Agents are replaced by a scripted edit, so this uses no logins and no quota.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
const root = mkdtempSync(join(tmpdir(), 'nightshift-e2e-')),
  port = 45133,
  url = 'http://127.0.0.1:' + port
const git = (dir, ...args) =>
  execFileSync('git', ['-c', 'user.name=Owner', '-c', 'user.email=owner@localhost', ...args], {
    cwd: join(root, dir),
    encoding: 'utf8',
  }).trim()
const real = execFileSync('which', ['docker'], { encoding: 'utf8' }).trim()
mkdirSync(join(root, 'bin'))
writeFileSync(
  join(root, 'bin/docker'),
  `#!/usr/bin/env node
const { spawnSync } = require('node:child_process')
let a = process.argv.slice(2)
const i = a.indexOf('astra-worker'), cmd = a.slice(i + 1).join(' ')
if (a[0] === 'run' && /^claude auth status/.test(cmd)) { console.log('{"authMethod":"claude.ai"}'); process.exit(0) }
if (a[0] === 'run' && a.some((x) => /^astra-(claude|codex|agy):/.test(x))) {
  if (!cmd.startsWith('claude --dangerously')) process.exit(1)
  const at = a.findIndex((x) => /^astra-claude:/.test(x))
  a.splice(at - 1, 2)
  a = [...a.slice(0, a.indexOf('astra-worker') + 1), 'bash', '-ec', process.env.FAKE_EDIT, 'agent', cmd]
}
process.exit(spawnSync(${JSON.stringify(real)}, a, { stdio: 'inherit' }).status ?? 1)
`,
  { mode: 0o755 },
)
git('.', 'init', '-q', '--bare', 'origin.git')
git('.', 'init', '-q', '-b', 'revamp', 'owner')
writeFileSync(join(root, 'owner/package.json'), '{"name":"t","scripts":{"build":"test ! -f broken"}}')
writeFileSync(join(root, 'owner/log.txt'), 'start\n')
writeFileSync(join(root, 'owner/.gitignore'), 'node_modules\n')
git('owner', 'add', '-A')
git('owner', 'commit', '-qm', 'start')
git('owner', 'push', '-q', '../origin.git', 'revamp')
git('.', 'clone', '-q', '-b', 'revamp', 'origin.git', 'server')
mkdirSync(join(root, 'data'))
writeFileSync(
  join(root, 'data/github.json'),
  JSON.stringify({ base: 'revamp', branch: 'nightshift', web: 'https://example.test/game' }),
)
const proc = spawn(process.execPath, ['server.ts'], {
  env: {
    ...process.env,
    PATH: join(root, 'bin') + delimiter + process.env.PATH,
    PORT: String(port),
    ASTRA_DATA: join(root, 'data'),
    ASTRA_REPO: join(root, 'server'),
    // The browser check expects the project to have Playwright installed, so borrow the image's copy.
    FAKE_EDIT:
      'mkdir -p node_modules; ln -sfn /usr/local/lib/node_modules/playwright node_modules/playwright; case "$1" in *BREAK*) if [ -f broken ]; then rm broken; echo fixed > fixed.txt; else touch broken; fi;; *) echo done >> log.txt; wc -l < log.txt;; esac',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const ids = []
let headers
const get = async (path) => (await fetch(url + path, { headers })).json()
const task = async (prompt) => {
  const { id, error } = await (
    await fetch(url + '/api', {
      method: 'POST',
      headers: { ...headers, Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add',
        prompt,
        team: ['claude'],
        models: { claude: 'sonnet', codex: 'default', agy: 'default' },
      }),
    })
  ).json()
  assert.ok(id, error)
  ids.push(id)
  return id
}
const finished = async (id) => {
  for (let i = 0; i < 240; i++) {
    const j = await get('/job/' + id)
    if (['Complete', 'Failed'].includes(j.status)) return j
    await sleep(250)
  }
  throw Error('Task did not finish: ' + JSON.stringify(await get('/job/' + id)))
}
try {
  await once(proc.stdout, 'data')
  headers = { Authorization: 'Bearer ' + readFileSync(join(root, 'data/token'), 'utf8') }
  for (let i = 0; i < 80 && !(await get('/api')).health.available.length; i++) await sleep(250)
  const base = git('origin.git', 'rev-parse', 'revamp')
  // Queued together, so the second only sees the first task's work if starting points are chosen late.
  const queued = [await task('First task'), await task('BREAK the build'), await task('Third task')]
  const [first, broken, third] = [
    await finished(queued[0]),
    await finished(queued[1]),
    await finished(queued[2]),
  ]
  assert.equal(first.status, 'Complete', first.logs.join('\n'))
  assert.equal(broken.status, 'Failed')
  assert.equal(broken.commit, undefined)
  assert.equal(third.status, 'Complete', third.logs.join('\n'))
  assert.equal(third.ref, first.commit)
  assert.equal(git('origin.git', 'rev-parse', 'nightshift'), third.commit)
  assert.equal(git('origin.git', 'show', 'nightshift:log.txt'), 'start\ndone\ndone')
  assert.equal(git('origin.git', 'log', '--format=%s', 'revamp..nightshift'), 'Third task\nFirst task')
  assert.equal(git('origin.git', 'rev-parse', 'revamp'), base)
  assert.equal((await get('/api')).github.error, '')
  // Resuming the broken task lets the agent repair it, then merges it with the newer work.
  await fetch(url + '/api', {
    method: 'POST',
    headers: { ...headers, Origin: url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'resume', id: queued[1] }),
  })
  const repaired = await finished(queued[1])
  assert.equal(repaired.status, 'Complete', repaired.logs.join('\n'))
  assert.equal(git('origin.git', 'show', 'nightshift:fixed.txt'), 'fixed')
  assert.equal(git('origin.git', 'show', 'nightshift:log.txt'), 'start\ndone\ndone')
  console.log('Tasks stack on nightshift, a broken build is held back until repaired, revamp is untouched')
} finally {
  proc.kill()
  await once(proc, 'exit')
  for (const id of ids) execFileSync(real, ['volume', 'rm', '-f', 'astra-work-' + id], { stdio: 'ignore' })
  rmSync(root, { recursive: true, force: true })
}
