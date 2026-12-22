// Opening the app while the server is asleep, one set of settings for every device, and results on the launcher.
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
const reply = {
  status: 'deallocated',
  online: false,
  queued: 0,
  budget: { hours: 6, spent: 1, target: 7.5, remaining: 90, left: 20, reserved: 5.5 },
  recent: [
    { title: 'Draw the crow', status: 'Complete', url: 'https://github.com/o/r/commit/1' },
    { title: 'Weather sounds <b>', status: 'Failed', url: 'javascript:alert(1)' },
  ],
}
const check = (name, engine, port) => async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nightshift-offline-'))
  const launcher = createServer(async (req, res) => {
    const file = { '/home': 'index.html', '/client': 'client.js' }[req.url]
    if (file) {
      res.setHeader('Content-Type', file.endsWith('js') ? 'text/javascript' : 'text/html; charset=utf-8')
      res.end(readFileSync('control/src/' + file))
    } else res.end(JSON.stringify({ queue: [], ...reply }))
  }).listen(0, '127.0.0.1')
  await once(launcher, 'listening')
  const home = 'http://127.0.0.1:' + launcher.address().port,
    url = 'http://127.0.0.1:' + port
  mkdirSync(join(root, 'bin'))
  writeFileSync(join(root, 'bin/docker'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  writeFileSync(join(root, 'power.json'), JSON.stringify({ url: home, worker: 'w', owner: 'o' }))
  let proc, silent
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
    silent = listen(() => {}).listen(port, '127.0.0.1')
    await once(silent, 'listening')
  }
  const b = await engine.launch()
  t.after(async () => {
    await b.close()
    proc.kill('SIGKILL')
    silent?.close()
    launcher.close()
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
  await phone.getByLabel('Claude Code model').selectOption('opus')
  await saved
  await phone.getByLabel('Claude Code effort').selectOption('max')
  const mac = await device()
  await expect(mac.getByLabel('Claude Code model')).toHaveValue('opus')
  await expect(mac.getByLabel('Claude Code effort')).toHaveValue('max')
  await phone.waitForFunction(async () => !!(await caches.match('/')))
  await phone.reload()
  await phone.getByLabel('Claude Code model').waitFor()
  await phone.evaluate(() => document.fonts.ready)
  await sleep()
  const started = Date.now()
  await phone.reload()
  await expect(phone.getByRole('heading', { name: 'The server is asleep' })).toBeVisible({
    timeout: 12000,
  })
  assert.ok(Date.now() - started < 11000, 'The answer came after ' + (Date.now() - started) + ' ms')
  if (shots) await phone.screenshot({ path: join(shots, 'asleep-' + name + '.png') })
  silent.closeAllConnections?.()
  const link = await phone.getByRole('link', { name: 'Open launcher' }).getAttribute('href')
  assert.equal(link, home + '/home')
  const page = await phone.context().newPage()
  await page.goto(link + '#key=' + 'a'.repeat(64))
  await expect(page.getByRole('link', { name: 'Draw the crow' })).toHaveAttribute('href', /commit\/1$/)
  // Titles come from agents. They are text, and only GitHub links are links.
  await expect(page.getByText('Weather sounds <b>')).toBeVisible()
  assert.equal(await page.getByRole('link', { name: 'Weather' }).count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  if (shots) await page.screenshot({ path: join(shots, 'launcher-' + name + '.png'), fullPage: true })
}
test('asleep, shared settings and launcher results', { concurrency: true, timeout: 60000 }, (t) =>
  Promise.all([
    t.test('chromium', check('chromium', chromium, 45141)),
    t.test('webkit', check('webkit', webkit, 45142)),
  ]),
)
