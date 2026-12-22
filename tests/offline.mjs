// Opening the app while the server is asleep, one set of settings for every device, and
// waking the server from the same screen.
// Uses a real server and browsers. Docker is replaced, so no task runs and nothing uses quota.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createServer as listen } from 'node:net'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { once } from 'node:events'
import { chromium, webkit, expect } from '@playwright/test'
const shots = process.env.SHOTS
const picture = readFileSync('tests/result.png').toString('base64')
const check = (name, engine, port) => async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nightshift-offline-'))
  const url = 'http://127.0.0.1:' + port
  const cloud = {
    status: 'deallocated',
    online: false,
    queued: 0,
    budget: { hours: 6, spent: 1, target: 7.5, remaining: 90, left: 60, reserved: 1.9 },
    recent: [
      {
        id: '1',
        title: 'Draw the crow',
        status: 'Complete',
        shot: true,
        url: 'https://github.com/o/r/commit/1',
      },
      { id: '2', title: 'Weather sounds <b>', status: 'Failed' },
    ],
  }
  const asked = []
  const service = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', url)
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    let body = ''
    for await (const chunk of req) body += chunk
    if (req.method === 'OPTIONS') return res.end()
    const d = JSON.parse(body)
    if (d.action === 'sync') return res.end(JSON.stringify({ queue: [], budget: cloud.budget }))
    assert.equal(req.headers.authorization, 'Bearer owner-key')
    if (d.action !== 'status') asked.push(d)
    if (d.action === 'shot') return res.end(JSON.stringify({ data: picture }))
    if (d.action === 'submit') Object.assign(cloud, { status: 'starting', queued: 1 })
    res.end(JSON.stringify(cloud))
  }).listen(0, '127.0.0.1')
  await once(service, 'listening')
  const home = 'http://127.0.0.1:' + service.address().port
  mkdirSync(join(root, 'bin'))
  writeFileSync(join(root, 'bin/docker'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  writeFileSync(join(root, 'power.json'), JSON.stringify({ url: home, worker: 'w', owner: 'owner-key' }))
  let proc, silent
  const open = new Set()
  const wake = async () => {
    proc = spawn(process.execPath, ['server.ts'], {
      env: {
        ...process.env,
        PATH: join(root, 'bin') + delimiter + process.env.PATH,
        PORT: String(port),
        ASTRA_DATA: root,
        ASTRA_REPO: process.cwd(),
        ASTRA_POWER: '1',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    await once(proc.stdout, 'data')
  }
  const sleep = async () => {
    proc.kill('SIGKILL')
    await once(proc, 'exit')
    // A stopped Azure server leaves connections hanging instead of refusing them.
    silent = listen((s) => open.add(s.on('error', () => {}))).listen(port, '127.0.0.1')
    await once(silent, 'listening')
  }
  const b = await engine.launch()
  t.after(async () => {
    await b.close()
    proc.kill('SIGKILL')
    silent?.close()
    service.close()
    rmSync(root, { recursive: true, force: true })
  })
  await wake()
  const device = async () => {
    const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage()
    p.setDefaultTimeout(8000)
    await p.goto(url + '/#' + readFileSync(join(root, 'token'), 'utf8'))
    await p.getByLabel('Claude Code model').waitFor()
    return p
  }
  const phone = await device()
  const saved = phone.waitForResponse((r) => r.request().postData()?.includes('"options"'))
  await phone.getByLabel('Claude Code model').selectOption('fable')
  await saved
  await phone.getByLabel('Claude Code effort').selectOption('xhigh')
  const mac = await device()
  await expect(mac.getByLabel('Claude Code model')).toHaveValue('fable')
  await expect(mac.getByLabel('Claude Code effort')).toHaveValue('xhigh')
  await phone.waitForFunction(async () => !!(await caches.match('/')))
  await phone.reload()
  await phone.getByLabel('Claude Code model').waitFor()
  await phone.evaluate(() => document.fonts.ready)
  await sleep()
  const started = Date.now()
  await phone.reload()
  await expect(phone.getByRole('heading', { name: 'The server is asleep' })).toBeVisible({ timeout: 12000 })
  assert.ok(Date.now() - started < 7000, 'The answer came after ' + (Date.now() - started) + ' ms')
  // Last night's work, with its picture, without starting anything.
  await phone.getByRole('button', { name: 'Draw the crow' }).click()
  await expect(phone.getByRole('img', { name: 'Result of Draw the crow' })).toBeVisible()
  await expect(phone.getByRole('link', { name: 'See the changes on GitHub' })).toHaveAttribute(
    'href',
    /commit\/1$/,
  )
  await expect(phone.getByText('Weather sounds <b>')).toBeVisible()
  assert.deepEqual(asked, [{ action: 'shot', id: '1' }])
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 390)
  if (shots) await phone.screenshot({ path: join(shots, 'asleep-' + name + '.png'), fullPage: true })
  // One tap queues the task and starts the server.
  await phone.getByLabel('Task prompt').fill('continue 3')
  await phone.getByRole('button', { name: 'Wake up and run' }).click()
  await expect(phone.getByRole('heading', { name: 'Waking up' })).toBeVisible()
  await expect(phone.getByText('1 task is ready')).toBeVisible()
  await expect(phone.getByLabel('Task prompt')).toHaveValue('')
  assert.equal(asked[1].prompt, 'continue 3')
  assert.match(asked[1].id, /^[a-f0-9-]{36}$/)
  if (shots) await phone.screenshot({ path: join(shots, 'waking-' + name + '.png') })
  // The dashboard comes back by itself once the server answers.
  silent.close()
  for (const s of open) s.destroy()
  await wake()
  await expect(phone.getByLabel('Claude Code model')).toBeVisible({ timeout: 15000 })
  if (shots) await phone.screenshot({ path: join(shots, 'awake-' + name + '.png'), fullPage: true })
}
test('the app while the server is asleep', { concurrency: true, timeout: 60000 }, (t) =>
  Promise.all([
    t.test('chromium', check('chromium', chromium, 45141)),
    t.test('webkit', check('webkit', webkit, 45142)),
  ]),
)
