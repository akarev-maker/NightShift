// End to end: real server, real worker containers and a local stand-in for GitHub.
// Agents are replaced by a scripted edit, so this uses no logins and no quota.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { pushService } from './pushService.mjs'
const phone = await pushService()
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
writeFileSync(
  join(root, 'owner/package-lock.json'),
  '{"name":"t","lockfileVersion":3,"requires":true,"packages":{"":{"name":"t"}}}',
)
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
// Stands in for the always-on Azure service, which keeps pictures for when the server sleeps.
const pictures = {}
const service = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const d = JSON.parse(body)
  if (d.action === 'shot') pictures[d.id] = Buffer.from(d.data, 'base64')
  const budget = { hours: 1, spent: 1, target: 7.5, remaining: 90, left: 60, reserved: 1.9 }
  res.end(JSON.stringify({ queue: [], budget }))
}).listen(0, '127.0.0.1')
await once(service, 'listening')
writeFileSync(
  join(root, 'data/power.json'),
  JSON.stringify({ url: 'http://127.0.0.1:' + service.address().port, worker: 'w', owner: 'o' }),
)
const proc = spawn(process.execPath, ['server.ts'], {
  env: {
    ...process.env,
    ...phone.env,
    PATH: join(root, 'bin') + delimiter + process.env.PATH,
    PORT: String(port),
    ASTRA_POWER: '1',
    ASTRA_DATA: join(root, 'data'),
    ASTRA_REPO: join(root, 'server'),
    // The browser check expects the project to have Playwright installed, so borrow the image's copy.
    // BREAK fails its first check. WRECK fails twice, which uses up the one automatic repair.
    FAKE_EDIT: `mkdir -p node_modules; ln -sfn /usr/local/lib/node_modules/playwright node_modules/playwright
      convert -size 40x20 xc:teal .git/nightshift.png
      echo x >> .git/calls; n=$(wc -l < .git/calls); rm -f broken
      case "$1" in
        *BREAK*) if [ $n -lt 2 ]; then touch broken; fi; echo repaired > break.txt;;
        *WRECK*) if [ $n -lt 3 ]; then touch broken; fi; echo repaired > wreck.txt;;
        *"Task: continue"*) echo piece >> log.txt; echo "Title: Piece $(grep -c piece log.txt)";;
        *) echo done >> log.txt;;
      esac`,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const inside = (id, ...cmd) =>
  execFileSync(real, [
    'run',
    '--rm',
    '--network=none',
    '-v',
    'astra-work-' + id + ':/work',
    'astra-worker',
    ...cmd,
  ])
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
  await fetch(url + '/api', {
    method: 'POST',
    headers: { ...headers, Origin: url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'notify', subscription: phone.subscription }),
  })
  // Queued together, so each only sees earlier work if starting points are chosen late.
  const queued = [await task('First task'), await task('BREAK the build'), await task('WRECK the build')]
  await task('continue 2')
  const [first, repaired, wrecked] = [
    await finished(queued[0]),
    await finished(queued[1]),
    await finished(queued[2]),
  ]
  assert.equal(first.status, 'Complete', first.logs.join('\n'))
  assert.equal(repaired.status, 'Complete', repaired.logs.join('\n'))
  // The picture the agent took is kept, and a copy stays readable while the server sleeps.
  assert.deepEqual(first.shots, ['result'])
  assert.ok(pictures[first.id], first.logs.join('\n'))
  assert.equal(pictures[first.id].readUInt32BE(16), 40, 'Not the picture the agent took')
  assert.equal(repaired.ref, first.commit)
  assert.equal(wrecked.status, 'Failed')
  assert.equal(wrecked.commit, undefined)
  // Dependencies can be gigabytes and are installed again on every start, so none are kept.
  for (const id of queued)
    assert.doesNotMatch(inside(id, 'ls', '-A').toString(), /node_modules/, 'Dependencies were left behind')
  const { jobs } = await get('/api')
  const pieces = jobs.filter((j) => j.series).reverse()
  ids.push(pieces[1].id)
  assert.equal(pieces.length, 2)
  for (const { id } of pieces) assert.equal((await finished(id)).status, 'Complete')
  assert.equal(git('origin.git', 'show', 'nightshift:log.txt'), 'start\ndone\npiece\npiece')
  assert.equal(
    git('origin.git', 'log', '--format=%s', 'revamp..nightshift'),
    'Piece 2\nPiece 1\nBREAK the build\nFirst task',
  )
  assert.equal(git('origin.git', 'rev-parse', 'revamp'), base)
  assert.equal((await get('/api')).github.error, '')
  // One message for the failure and one when everything is done, not one for every task.
  for (let i = 0; i < 40 && phone.messages.length < 2; i++) await sleep(250)
  assert.deepEqual(
    phone.messages.map((m) => [m.title, m.body]),
    [
      ['Nightshift needs you', 'Stopped: WRECK the build'],
      ['4 tasks finished', 'Piece 2'],
    ],
  )
  assert.equal(
    phone.messages[1].url,
    'https://example.test/game/commit/' + git('origin.git', 'rev-parse', 'nightshift'),
  )
  // Resuming the failed task sends the agent back in, then merges it with the newer work.
  // A power cut can leave Git's lock file behind, which must not block it.
  inside(queued[2], 'touch', '.git/index.lock')
  await fetch(url + '/api', {
    method: 'POST',
    headers: { ...headers, Origin: url, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'resume', id: queued[2] }),
  })
  await sleep(500)
  const resumed = await finished(queued[2])
  assert.equal(resumed.status, 'Complete', resumed.logs.join('\n'))
  assert.equal(git('origin.git', 'show', 'nightshift:wreck.txt'), 'repaired')
  assert.equal(git('origin.git', 'show', 'nightshift:log.txt'), 'start\ndone\npiece\npiece')
  console.log('Pieces stack in order, broken builds are repaired once or held back, revamp is untouched')
} finally {
  proc.kill()
  await once(proc, 'exit')
  phone.close()
  service.close()
  for (const id of ids) execFileSync(real, ['volume', 'rm', '-f', 'astra-work-' + id], { stdio: 'ignore' })
  rmSync(root, { recursive: true, force: true })
}
