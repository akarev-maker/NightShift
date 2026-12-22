// Phone delivery and restarts, with a real server and a local stand-in for the Azure launcher.
// Docker is replaced by a command that always fails, so no task ever starts and nothing uses quota.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { pushService } from './pushService.mjs'
const port = 45135,
  url = 'http://127.0.0.1:' + port
const settings = {
  team: ['claude', 'codex'],
  models: { claude: 'sonnet', codex: 'default', agy: 'default' },
}
async function setup(t, queue = [], docker = 'exit 1', env = {}) {
  const root = mkdtempSync(join(tmpdir(), 'nightshift-queue-'))
  const launcher = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const { ack = [], recent } = JSON.parse(body)
    if (recent) server.recent = recent
    queue = queue.filter((j) => !ack.includes(j.id))
    res.end(JSON.stringify({ queue, budget: { left: 50, remaining: 50 } }))
  }).listen(0, '127.0.0.1')
  await once(launcher, 'listening')
  mkdirSync(join(root, 'bin'))
  writeFileSync(join(root, 'bin/docker'), '#!/bin/sh\n' + docker + '\n', { mode: 0o755 })
  writeFileSync(
    join(root, 'power.json'),
    JSON.stringify({ url: 'http://127.0.0.1:' + launcher.address().port, worker: 'w', owner: 'o' }),
  )
  let proc
  const server = {
    async open() {
      proc = spawn(process.execPath, ['server.ts'], {
        env: {
          ...process.env,
          PATH: join(root, 'bin') + delimiter + process.env.PATH,
          PORT: String(port),
          ASTRA_DATA: root,
          ASTRA_REPO: process.cwd(),
          ASTRA_POWER: '1',
          ...env,
        },
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      await once(proc.stdout, 'data')
    },
    async close() {
      if (proc.exitCode !== null || proc.signalCode) return
      proc.kill('SIGKILL')
      await once(proc, 'exit')
    },
    headers: () => ({ Authorization: 'Bearer ' + readFileSync(join(root, 'token'), 'utf8') }),
    // Oldest first, which is the order they run in.
    jobs: async () =>
      (await (await fetch(url + '/api', { headers: server.headers() })).json()).jobs.reverse(),
    power: async () => (await (await fetch(url + '/api', { headers: server.headers() })).json()).power,
    job: async (id) => (await fetch(url + '/job/' + id, { headers: server.headers() })).json(),
    add: (data) => server.post({ ...settings, ...data, action: 'add' }),
    post: async (data) =>
      (
        await fetch(url + '/api', {
          method: 'POST',
          headers: { ...server.headers(), Origin: url, 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        })
      ).json(),
    // What the database holds when the power goes while this task runs.
    running(id) {
      const db = new DatabaseSync(join(root, 'astra.db'))
      const { value } = db.prepare('SELECT value FROM state WHERE key=?').get('job:' + id)
      const job = { ...JSON.parse(value), status: 'Running' }
      db.prepare('INSERT OR REPLACE INTO state VALUES(?,?)').run('job:' + id, JSON.stringify(job))
      db.close()
    },
    delivered: () => queue.length === 0,
    deliver: (item) => queue.push(item),
  }
  t.after(async () => {
    await server.close()
    launcher.close()
    rmSync(root, { recursive: true, force: true })
  })
  await server.open()
  return server
}
const until = async (check) => {
  for (let i = 0; i < 100 && !(await check()); i++) await sleep(100)
  assert.ok(await check())
}
test('pieces keep their order when the server restarts during the first one', async (t) => {
  const server = await setup(t)
  await server.add({ prompt: 'continue 10' })
  const before = (await server.jobs()).map((j) => j.id)
  await server.close()
  server.running(before[0])
  await server.open()
  await until(async () => (await server.jobs()).every((j) => j.status === 'Queued'))
  assert.deepEqual(
    (await server.jobs()).map((j) => j.id),
    before,
  )
})
test('a piece interrupted twice holds the later pieces back', async (t) => {
  const server = await setup(t)
  await server.add({ prompt: 'continue 3' })
  const [first] = await server.jobs()
  for (const expected of ['Queued', 'Paused']) {
    await server.close()
    server.running(first.id)
    await server.open()
    await until(async () => (await server.job(first.id)).status === expected)
  }
  assert.deepEqual(
    (await server.jobs()).map((j) => j.status),
    ['Paused', 'Paused', 'Paused'],
  )
})
test('a phone message is queued even before Codex has reported its effort levels', async (t) => {
  const id = randomUUID()
  const server = await setup(t, [
    { id, prompt: 'Fix it', options: { ...settings, effort: { codex: 'max' } } },
  ])
  await until(server.delivered)
  const job = await server.job(id)
  assert.equal(job.status, 'Queued', job.logs.join('\n'))
  assert.equal(job.effort.codex, 'max')
})
test('a phone message that cannot be queued says why', async (t) => {
  const id = randomUUID()
  const server = await setup(t, [
    { id, prompt: 'Fix it', options: { ...settings, effort: { claude: 'odd' } } },
  ])
  await until(server.delivered)
  const job = await server.job(id)
  assert.equal(job.status, 'Failed')
  assert.match(job.logs.join('\n'), /Unsupported effort for Claude Code/)
})
test('a phone message uses the models last chosen on the dashboard, not the ones from pairing', async (t) => {
  const id = randomUUID()
  const server = await setup(t)
  const chosen = {
    team: ['claude'],
    models: { ...settings.models, claude: 'opus' },
    effort: { claude: 'max' },
  }
  assert.ok((await server.post({ ...chosen, team: [], action: 'options' })).error)
  assert.ok((await server.post({ ...chosen, action: 'options' })).ok)
  await server.close()
  server.deliver({ id, prompt: 'Fix it', options: settings })
  await server.open()
  await until(server.delivered)
  const job = await server.job(id)
  assert.deepEqual([job.team, job.models.claude, job.effort], [['claude'], 'opus', { claude: 'max' }])
  const state = await (await fetch(url + '/api', { headers: server.headers() })).json()
  assert.equal(state.options.models.claude, 'opus', 'Another device starts with the same settings')
})
test('the launcher hears what happened, so results can be read while the server sleeps', async (t) => {
  const server = await setup(t, [], '[ "$1" = image ]')
  await server.add({ prompt: 'Check the build', check: true })
  await until(() => server.recent?.[0]?.status === 'Failed')
  assert.deepEqual(server.recent, [{ title: 'Check the build', status: 'Failed' }])
})
test('changes asked for too early are an error, never a file with the wrong contents', async (t) => {
  const server = await setup(t)
  const { id } = await server.add({ prompt: 'Fix it' })
  const r = await fetch(url + '/job/' + id + '/patch', { headers: server.headers() })
  assert.equal(r.status, 400)
})
test('the server goes to sleep two minutes after its last task stops', async (t) => {
  // The worker image is found, but nothing can run in it, so the task stops at once.
  const server = await setup(t, [], '[ "$1" = image ]')
  const started = await server.power()
  assert.ok(started.deadline - started.now > 9 * 60000, 'Starting the server allows ten minutes')
  const { id } = await server.add({ prompt: 'Check', check: true })
  await until(async () => (await server.job(id)).status === 'Failed')
  const { deadline, now } = await server.power()
  assert.ok(deadline - now > 60000 && deadline - now <= 120000, 'Sleeps in ' + (deadline - now) + ' ms')
})
test('a device hears when a task needs the owner, until it unsubscribes or disappears', async (t) => {
  const phone = await pushService()
  t.after(phone.close)
  const server = await setup(t, [], '[ "$1" = image ]', phone.env)
  const { subscription } = phone
  assert.ok((await server.post({ action: 'notify', subscription: { endpoint: 'http://x.test' } })).error)
  const fail = async () => {
    const { id } = await server.add({ prompt: 'Check the build', check: true })
    await until(async () => (await server.job(id)).status === 'Failed')
  }
  await server.post({ action: 'notify', subscription, test: true })
  await until(() => phone.messages.length === 1)
  assert.equal(phone.messages[0].title, 'Notifications are on')
  // The browser registers again on every visit. That must not send anything twice.
  await server.post({ action: 'notify', subscription })
  await fail()
  await until(() => phone.messages.length === 2)
  assert.equal(phone.messages[1].title, 'Nightshift needs you')
  assert.equal(phone.messages[1].body, 'Stopped: Check the build')
  assert.match(phone.messages[1].url, /\/home$/)
  // Subscriptions survive a restart, since the server restarts every time it wakes up.
  await server.close()
  await server.open()
  await fail()
  await until(() => phone.messages.length === 3)
  phone.gone = true
  await fail()
  await until(() => phone.requests === 4)
  phone.gone = false
  await sleep(300)
  await fail()
  await sleep(500)
  assert.equal(phone.requests, 4, 'A device that is gone is not tried again')
  await server.post({ action: 'notify', subscription })
  await server.post({ action: 'unnotify', endpoint: subscription.endpoint })
  await fail()
  await sleep(500)
  assert.equal(phone.requests, 4)
})
