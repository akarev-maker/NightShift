import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { request } from 'node:http'
import { mkdirSync, writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
mkdirSync('.data', { recursive: true })
const dir = mkdtempSync('.data/integration-'),
  port = 45131,
  url = 'http://127.0.0.1:' + port
let proc, token
const open = async () => {
  proc = spawn(process.execPath, ['server.ts'], {
    env: { ...process.env, PORT: String(port), ASTRA_DATA: dir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  await once(proc.stdout, 'data')
  token = readFileSync(dir + '/token', 'utf8')
}
const close = async () => {
  proc.kill()
  await once(proc, 'exit')
}
const get = async (path = '/api') =>
  (await fetch(url + path, { headers: { Authorization: 'Bearer ' + token } })).json()
const post = async (data) =>
  (
    await fetch(url + '/api', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, Origin: url, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
  ).json()
const info = {
  action: 'add',
  models: { claude: 'sonnet', agy: 'default', codex: 'default' },
  prompt: 'docker integration',
  team: ['codex'],
  check: true,
}
test('protected API, pause, restart and cancel a real Docker job', { timeout: 90000 }, async () => {
  let id
  try {
    await open()
    assert.equal((await fetch(url + '/api')).status, 401)
    assert.equal(
      (
        await fetch(url + '/api', {
          headers: { Authorization: 'Bearer ' + token, Origin: 'https://evil.invalid' },
        })
      ).status,
      403,
    )
    const name = 'astra.example',
      user = 'owner@example.test'
    writeFileSync(dir + '/phone.json', JSON.stringify({ name, user }))
    const phone = (headers = {}, path = '/api', method = 'GET') =>
      new Promise((resolve, reject) => {
        request(
          url + path,
          {
            method,
            headers: { host: name, 'x-astra-link': token, 'tailscale-user-login': user, ...headers },
          },
          (res) => {
            res.resume()
            resolve(res.statusCode)
          },
        )
          .on('error', reject)
          .end(method === 'POST' ? JSON.stringify({ action: 'pause', value: true }) : undefined)
      })
    assert.equal(await phone(), 200)
    assert.equal(await phone({ 'sec-fetch-site': 'cross-site' }, '/'), 200)
    assert.equal(await phone({ 'sec-fetch-site': 'cross-site' }), 403)
    assert.equal(await phone({ 'tailscale-user-login': 'another@example.test' }), 403)
    assert.equal(await phone({ 'x-astra-link': 'wrong' }), 403)
    assert.equal(await phone({ host: 'wrong.example' }), 403)
    const form = { 'content-type': 'application/json' }
    assert.equal(await phone(form, '/api', 'POST'), 403)
    assert.equal(await phone({ ...form, origin: 'https://' + name }, '/api', 'POST'), 200)
    assert.equal((await get()).health.paused, true)
    assert.ok((await post({ ...info, team: ['bad'] })).error)
    await post({ action: 'pause', value: true })
    assert.ok((await post({ ...info, effort: { claude: '--bad' } })).error)
    id = (await post({ ...info, effort: { codex: 'medium' } })).id
    assert.ok(id)
    await close()
    // The first interruption continues by itself. A second one waits for the owner.
    for (const expected of ['Queued', 'Paused']) {
      const db = new DatabaseSync(dir + '/astra.db')
      db.prepare("UPDATE state SET value=json_set(value,'$.status','Running') WHERE key=?").run('job:' + id)
      db.close()
      await open()
      for (let i = 0; i < 50 && (await get()).jobs[0].status !== expected; i++) await sleep(100)
      assert.equal((await get()).jobs[0].status, expected)
      if (expected === 'Queued') await close()
    }
    assert.equal((await get()).jobs[0].effort.codex, 'medium')
    assert.equal((await get()).health.paused, true)
    await post({ action: 'resume', id })
    await post({ action: 'pause', value: false })
    for (let i = 0; i < 120 && !(await get('/job/' + id)).initialized; i++) await sleep(250)
    assert.equal((await get()).jobs[0].status, 'Running')
    await post({ action: 'cancel', id })
    const attached = () =>
      execFileSync('docker', ['ps', '-aq', '--filter', 'volume=astra-work-' + id]).length
    // The workspace can be deleted only once the task has fully stopped and cleaned up.
    for (let i = 0; i < 50 && (await post({ action: 'release', id })).error; i++) await sleep(250)
    assert.equal((await get()).jobs[0].released, true)
    assert.equal(attached(), 0)
    assert.equal((await get()).jobs[0].status, 'Cancelled')
    assert.equal(execFileSync('docker', ['ps', '-q', '--filter', 'name=astra-' + id]).length, 0)
  } finally {
    if (proc.exitCode == null && !proc.killed) await close()
    if (id) execFileSync('docker', ['volume', 'rm', '-f', 'astra-work-' + id])
    rmSync(dir, { recursive: true })
  }
})
