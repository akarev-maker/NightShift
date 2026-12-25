import { CloudPower, plan } from './power.ts'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import {
  defaults,
  type Options,
  choices,
  levels,
  agents,
  route,
  names,
  pieces,
  type Job,
  type Health,
} from './shared.ts'
import { cli, probe, watchClaude, stop, docker, collaborate, changes, volume, image } from './runner.ts'
import { GitHub } from './github.ts'
import { announcement, device, newKeys, push, stranded, type Device, type Keys, type Note } from './push.ts'
process.umask(0o077)
const dir = process.env.ASTRA_DATA || '.data'
mkdirSync(dir, { recursive: true })
const db = new DatabaseSync(dir + '/astra.db')
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY,value TEXT)')
function read<T>(k: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM state WHERE key=?').get(k)
  return row ? JSON.parse(String(row.value)) : fallback
}
function save(k: string, data: unknown) {
  db.prepare('INSERT OR REPLACE INTO state VALUES(?,?)').run(k, JSON.stringify(data))
}
const cwd = process.env.ASTRA_REPO || homedir() + '/Documents/Projects/Fun_Learn'
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const h: Health = {
  worker: false,
  available: [],
  limits: read('limits', {}),
  project: process.env.ASTRA_NAME || 'Mossgate',
  ref: '',
  branch: '',
  paused: read('paused', false),
}
// Present only where GitHub was connected with deploy/github.sh.
const github = existsSync(dir + '/github.json')
  ? new GitHub(cwd, JSON.parse(readFileSync(dir + '/github.json', 'utf8')))
  : undefined
let githubError = '',
  fetched = 0
async function pull() {
  if (!github || Date.now() - fetched < 600000) return
  fetched = Date.now()
  h.branch = github.target.branch
  try {
    await github.fetch(1)
    githubError = ''
  } catch {
    githubError = 'Could not reach GitHub. Tasks will retry when they start.'
  }
  h.ref = await github.latest()
}
function head() {
  if (github) return
  try {
    h.branch = git('branch', '--show-current')
    h.ref = git('rev-parse', 'HEAD')
  } catch {
    h.ref = ''
  }
}
head()
const jobs: Job[] = db
  .prepare("SELECT value FROM state WHERE key LIKE 'job:%' ORDER BY rowid DESC")
  .all()
  .map((r) => JSON.parse(String(r.value)) as Job)
  .sort((a, b) => b.created - a.created)
const persist = (j: Job) => save('job:' + j.id, j)
function append(j: Job, s: string) {
  j.logs.push(s.replace(/(?:sk-|gh[oprsu]_|github_pat_|Bearer )[\w.-]{12,}/gi, '[redacted]').slice(-3000))
  j.logs = j.logs.slice(-120)
}
function log(j: Job, s: string) {
  append(j, s)
  persist(j)
}
// Tools can print many times a second. Saving every line would make the server wait for its disk each time.
let saving: NodeJS.Timeout | undefined
function output(j: Job, s: string) {
  append(j, s)
  saving ??= setTimeout(() => {
    saving = undefined
    persist(j)
  }, 1000)
}
// The models, effort and team last chosen on any dashboard. Phone tasks use them too.
let chosen = read<Options>('options', defaults)
const pushKeys = read<Keys | null>('push-keys', null) ?? newKeys()
save('push-keys', pushKeys)
let devices = read<Device[]>('push-devices', []),
  finished = 0
const setDevices = (list: Device[]) => save('push-devices', (devices = list))
async function tell(list: Device[], note: Note) {
  const gone = await push(list, pushKeys, note)
  if (gone.length) setDevices(devices.filter((d) => !gone.includes(d.endpoint)))
}
const saved = (j: Job) => (j.commit && github ? github.target.web + '/commit/' + j.commit : undefined)
// Shown while this server sleeps, so reading results does not mean paying to wake it.
const recent = () =>
  jobs
    .filter(
      (j) =>
        ['Running', 'Complete', 'Failed'].includes(j.status) || (j.status === 'Paused' && j.initialized),
    )
    .slice(0, 5)
    .map((j) => ({
      id: j.id,
      title: (j.title || j.prompt).slice(0, 140),
      status: j.status,
      url: saved(j),
      shot: j.shots?.includes('result'),
    }))
function announce(j: Job) {
  if (j.status === 'Complete') finished++
  const text = announcement(j, jobs, h.paused, finished)
  if (!text) return
  if (j.status === 'Complete') finished = 0
  // The server sleeps soon after this, so the link has to work without it.
  void tell(devices, { ...text, url: saved(j) ?? '/' })
}
let active: Job | undefined,
  controller: AbortController | undefined,
  refreshing = false
const power =
  process.env.ASTRA_POWER === '1'
    ? new CloudPower(JSON.parse(readFileSync(dir + '/power.json', 'utf8')))
    : undefined
function budgetSpent() {
  return !!power?.budget && (power.budget.left <= 0 || power.budget.remaining <= 0)
}
function policy() {
  if (!power) return
  const decision = plan(
    jobs,
    budgetSpent() ? { ...h, paused: true } : h,
    power.idle,
    budgetSpent() ? 0 : power.hold,
    Date.now(),
    !!active || !!releasing.size,
  )
  if (budgetSpent() && !decision.busy) decision.reason = 'Budget reached'
  return {
    ...decision,
    held: power.hold > Date.now() && power.hold === decision.deadline,
    watching: power.watching() && !budgetSpent(),
    stopping: power.stopping,
    error: power.error,
    budget: power.budget,
    now: Date.now(),
  }
}
async function shutdown(automatic = false) {
  if (!power || power.stopping) throw Error('Cloud power unavailable')
  const state = policy()!
  if (state.busy)
    throw Error('Finish or pause queued work before shutdown. Active jobs must finish or be cancelled.')
  power.stopping = true
  try {
    const result = await power.request({ action: 'sleep', wake: state.wake })
    if (!result.accepted) throw Error('A phone task is awaiting delivery. Try again after it arrives.')
    const note = automatic && stranded(jobs, state.reason)
    if (note) void tell(devices, { ...note, url: '/' })
    // Azure normally ends this process within a minute or two. If it never does, become usable
    // again so the idle timer can retry instead of leaving a paid server stuck.
    setTimeout(() => {
      power.stopping = false
      power.error = 'Azure has not turned the server off yet. Trying again.'
    }, 5 * 60000).unref()
  } catch (e) {
    power.stopping = false
    if (automatic) {
      power.error = 'Could not shut down. Trying again in a minute.'
      power.idle = Date.now() - 9 * 60000
    }
    throw e
  }
}
async function powerSync() {
  if (!power || power.checking || power.stopping) return
  power.checking = true
  try {
    const state = policy()!
    const result = await power.request({
      action: 'sync',
      deadline: state.deadline,
      wake: state.wake,
      busy: state.busy,
      recent: recent(),
      ack: power.ack,
      diskChange: power.config.diskChange,
    })
    if (power.stopping) return
    power.budget = result.budget
    power.ack = []
    power.error = ''
    for (const item of result.queue) {
      if (!jobs.some((j) => j.id === item.id)) {
        if (jobs.filter((j) => ['Queued', 'Waiting', 'Running'].includes(j.status)).length >= 25) break
        try {
          submit({ ...chosen, prompt: item.prompt }, item.id)
        } catch (e) {
          // Never silently change model, effort or mode to make a request fit.
          const j: Job = {
            ...defaults,
            id: item.id,
            prompt: item.prompt,
            ref: h.ref,
            created: Date.now(),
            due: Date.now(),
            logs: [],
            released: true,
            status: 'Failed',
          }
          jobs.unshift(j)
          log(j, 'Not queued: ' + (e as Error).message + '. Check the agent settings on the dashboard.')
          announce(j)
        }
      }
      power.ack.push(item.id)
    }
    if (power.ack.length) setTimeout(() => void powerSync(), 500)
  } catch {
    power.error = 'Could not sync phone queue or budget. Will retry.'
  } finally {
    power.checking = false
  }
}
async function refresh() {
  if (refreshing || active) return
  refreshing = true
  try {
    head()
    await pull()
    await probe(h)
  } finally {
    refreshing = false
  }
}
async function capture(id: string, name: string) {
  const { stdout } = await promisify(execFile)(
    'docker',
    [
      'run',
      '--rm',
      '--network=none',
      '--cap-drop=ALL',
      '-v',
      volume(id) + ':/work:ro',
      image,
      'cat',
      name === 'result' ? '.git/nightshift.png' : '.git/astra-' + name + '.png',
    ],
    { timeout: 15000, encoding: 'buffer', maxBuffer: 6000000 },
  )
  if (stdout.readUInt32BE(0) !== 0x89504e47) throw Error('Invalid capture')
  return stdout
}
// Later pieces would start without this one and spend usage building it again.
function holdSeries(j: Job, reason: string) {
  for (const next of jobs)
    if (j.series && next.series === j.series && ['Queued', 'Waiting'].includes(next.status)) {
      next.status = 'Paused'
      log(next, reason + ' Resume that one first.')
    }
}
async function run(j: Job) {
  active = j
  controller = new AbortController()
  const signal = controller.signal
  const timer = setTimeout(() => controller?.abort(new Error('Eight-hour run limit reached')), 8 * 3600000)
  const phase = (name: string) => {
    j.phase = name
    log(j, name)
  }
  const step = (s: string) => output(j, s)
  const shell = (script: string, input?: Buffer) =>
    docker(j, signal, step, ['bash', '-ec', script], undefined, input)
  // Dependencies can be gigabytes and are installed again on every start, so none are kept.
  // Has its own signal because it also runs after a cancellation.
  const tidy = async () => {
    if (!j.initialized) return
    const script =
      'if [ -f package-lock.json ] && git check-ignore -q node_modules; then rm -rf node_modules; fi'
    await docker(j, AbortSignal.timeout(5 * 60000), step, ['bash', '-c', script]).catch(() => {})
  }
  // Runs on the server and uses no AI. A project can add quick checks as an npm script named nightshift.
  const verify = async () => {
    j.shots = []
    phase(j.qa ? 'Running full QA' : 'Checking the project')
    await shell(j.qa ? 'npm run qa' : 'npm run nightshift --if-present && npm run build')
    phase('Checking Chromium and WebKit')
    const result = await docker(
      j,
      signal,
      step,
      ['node', '--input-type=module'],
      undefined,
      readFileSync('preview.mjs'),
    )
    const own = await shell('test ! -s .git/nightshift.png || echo Captured result')
    j.shots = ['result', 'chromium', 'webkit'].filter((name) => (own + result).includes('Captured ' + name))
  }
  j.status = 'Running'
  try {
    if (github && !j.initialized) {
      phase('Getting the latest from GitHub')
      const from = await github.start()
      h.ref = j.ref = from.ref
      if (from.note) step(from.note)
    }
    signal.throwIfAborted()
    phase('Starting isolated workspace · ' + j.ref.slice(0, 8))
    if (!j.initialized) {
      // A cancelled archive extraction is never reused as a baseline.
      await promisify(execFile)('docker', ['volume', 'rm', '-f', volume(j.id)])
      const { stdout } = await promisify(execFile)(
        'git',
        ['archive', j.ref, '--', '.', ':(exclude)saves', ':(exclude).env*', ':(exclude)**/.env*'],
        { cwd, encoding: 'buffer', maxBuffer: 300 * 1024 * 1024, signal },
      )
      await shell(
        'tar xf - && git init -q && git add -f . && git -c user.email=local@astra -c user.name=Astra commit -qm snapshot && git tag astra-base',
        stdout,
      )
      j.initialized = true
      persist(j)
    } else {
      // Nothing else is using this workspace, so a lock can only be left over from a sudden stop.
      await shell('rm -f .git/index.lock; git rev-parse --verify astra-base')
    }
    phase('Installing dependencies')
    await shell('if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; fi')
    let patch: Buffer | undefined
    while (true) {
      if (!j.check && !j.implemented) {
        const done = await collaborate(
          j,
          h,
          async (a, p) => {
            signal.throwIfAborted()
            phase([names[a], j.models[a], j.effort?.[a]].filter(Boolean).join(' · '))
            return docker(j, signal, step, cli(a, j.models[a], p, j.effort?.[a]), a)
          },
          step,
          () => changes(j.id),
        )
        signal.throwIfAborted()
        if (!done) {
          await tidy()
          signal.throwIfAborted()
          j.status = 'Waiting'
          j.due = Math.min(
            ...j.team.map((a) => h.limits[a] || Date.now() + 1800000).filter((t) => t > Date.now()),
            Date.now() + 1800000,
          )
          step('Waiting for available usage')
          return
        }
        j.implemented = true
        persist(j)
      }
      patch = j.check ? undefined : await changes(j.id)
      if (!j.check && !j.qa && !patch?.length) break
      try {
        await verify()
        break
      } catch (e) {
        if (signal.aborted || j.check) throw e
        // One automatic repair with only the failure as context. A second failure waits for Resume.
        j.implemented = false
        j.findings = 'The project check failed:\n' + String(e).slice(-5000)
        if (j.repaired) throw e
        j.repaired = true
        step('The check failed. Sending the failure back to be fixed.')
      }
    }
    signal.throwIfAborted()
    if (github && patch) {
      phase('Saving to GitHub')
      j.commit = await github.publish(
        j.ref,
        patch,
        j.title ? j.title + '\n\n' + (j.summary ?? '') : j.prompt,
      )
      if (j.commit) h.ref = j.commit
      step(j.commit ? 'Added to ' + github.target.branch : 'No file changes to save')
    }
    if (power && j.shots?.includes('result')) {
      await capture(j.id, 'result')
        .then((shot) => power!.request({ action: 'shot', id: j.id, data: shot.toString('base64') }))
        .catch((e) => step('Picture not kept for when the server sleeps: ' + e.message.slice(0, 200)))
    }
    await tidy()
    j.phase = 'Finished'
    j.status = 'Complete'
    step('Finished · ' + new Date().toISOString())
    for (const next of jobs)
      if (j.series && next.series === j.series && next.status === 'Paused' && !next.initialized) {
        next.status = 'Queued'
        log(next, 'Continuing after the earlier piece finished.')
      }
  } catch (e) {
    await tidy()
    if (j.status === 'Running') {
      j.status = 'Failed'
      step(String(e))
      holdSeries(j, 'Paused because an earlier piece failed.')
    }
  } finally {
    clearTimeout(timer)
    save('limits', h.limits)
    active = undefined
    controller = undefined
    persist(j)
    announce(j)
    if (power) {
      power.finished()
      void powerSync()
      void refresh()
    }
  }
}
function tick() {
  if (power) {
    if (power.stopping) return
    const decision = policy()!
    if (decision.deadline && decision.deadline <= Date.now()) {
      void shutdown(true).catch(() => {})
      return
    }
  }
  if (active || refreshing || h.paused || !h.worker || budgetSpent()) return
  const next = jobs
    .slice()
    .reverse()
    .find(
      (j) =>
        ['Queued', 'Waiting'].includes(j.status) &&
        j.due <= Date.now() &&
        (j.check || j.implemented || route(j, h).length) &&
        // Pieces of one "continue 5" run strictly in order, since each builds on the last.
        !(
          j.series &&
          jobs
            .slice(jobs.indexOf(j) + 1)
            .some((o) => o.series === j.series && ['Queued', 'Waiting'].includes(o.status))
        ),
    )
  if (next) void run(next)
}
function submit(data: any, id: string = randomUUID()) {
  const count = typeof data.prompt === 'string' ? pieces(data.prompt) : 0
  if (count < 2) return create(data, id)
  if (jobs.filter((j) => ['Queued', 'Waiting', 'Running'].includes(j.status)).length + count > 25)
    throw Error('Queue is full')
  const piece = { ...data, prompt: 'continue' }
  create(piece, id, id)
  for (let i = 1; i < count; i++) create(piece, randomUUID(), id)
  return id
}
function settings(data: any): Options {
  const { team, models } = data
  if (
    !Array.isArray(team) ||
    !team.length ||
    !team.every((a) => agents.includes(a)) ||
    !agents.every((a) => typeof models?.[a] === 'string' && /^[\w][\w.:/-]{0,95}$/.test(models[a]))
  )
    throw Error('Check agents and model IDs')
  const effort: Options['effort'] = {}
  for (const a of agents) {
    const v = data.effort?.[a]
    if (v === undefined || v === '') continue
    // Codex lists its levels only after a sign-in check, which may not have passed yet after waking.
    const known = a === 'codex' && !h.efforts ? levels : choices(a, models[a], h)
    if (!known.includes(v)) throw Error('Unsupported effort for ' + names[a])
    effort[a] = v
  }
  return { team, models, effort, qa: data.qa === true }
}
function create(data: any, id: string = randomUUID(), series?: string) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw Error('Invalid task ID')
  const { prompt } = data
  if (jobs.filter((j) => ['Queued', 'Waiting', 'Running'].includes(j.status)).length >= 25)
    throw Error('Queue is full')
  if (!h.ref || typeof prompt !== 'string' || !prompt.trim() || prompt.length > 16000)
    throw Error('Check project and prompt')
  const j: Job = {
    ...settings(data),
    id,
    series,
    prompt: prompt.trim(),
    ref: h.ref,
    check: data.check === true,
    // Always later than the last task. A tie would lose the order of pieces after a restart.
    created: Math.max(Date.now(), (jobs[0]?.created ?? 0) + 1),
    due: Number.isFinite(data.due) ? data.due : Date.now(),
    logs: [],
    status: 'Queued',
  }
  power?.touch()
  jobs.unshift(j)
  persist(j)
  return j.id
}
const port = Number(process.env.PORT || 4317)
if (!existsSync(dir + '/token')) writeFileSync(dir + '/token', randomUUID(), { mode: 0o600, flag: 'wx' })
const secret = readFileSync(dir + '/token', 'utf8').trim()
if (secret.length < 32) throw Error('Invalid private dashboard key')
function paired() {
  try {
    return JSON.parse(readFileSync(dir + '/phone.json', 'utf8'))
  } catch {
    return null
  }
}
const releasing = new Set<string>()
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; connect-src 'self' " +
      (power ? new URL(power.config.url).origin : '') +
      "; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  )
  // Phones load the dashboard over mobile data.
  const reply = (body: string | Buffer) => {
    if (/\bgzip\b/.test(String(req.headers['accept-encoding']))) {
      res.setHeader('Content-Encoding', 'gzip')
      body = gzipSync(body)
    }
    res.end(body)
  }
  const send = (data: any) => {
    res.setHeader('Content-Type', 'application/json')
    reply(JSON.stringify(data))
  }
  try {
    const path = req.url || '/'
    const host = req.headers.host
    const local = [`localhost:${port}`, `127.0.0.1:${port}`].includes(host || '')
    const phone = local ? null : paired()
    const origin = phone ? 'https://' + phone.name : null
    const expected = local ? 'http://' + host : origin
    if (
      !expected ||
      (!local &&
        ('https://' + host !== origin ||
          req.headers['x-astra-link'] !== secret ||
          req.headers['tailscale-user-login'] !== phone.user)) ||
      (req.headers.origin && req.headers.origin !== expected) ||
      (req.headers['sec-fetch-site'] === 'cross-site' && !(req.method === 'GET' && path === '/'))
    ) {
      res.writeHead(403).end()
      return
    }
    if (
      local &&
      (path === '/api' || path.startsWith('/job/')) &&
      req.headers.authorization !== 'Bearer ' + secret
    ) {
      res.writeHead(401).end()
      return
    }
    if (req.method === 'GET') {
      if (path === '/api') {
        if (power && !power.stopping && !budgetSpent() && req.headers['x-nightshift-viewing'] === '1')
          power.present()
        return send({
          phone: paired()?.name,
          push: pushKeys.publicKey,
          options: chosen,
          power: policy(),
          github: github && { ...github.target, error: githubError },
          health: h,
          jobs: jobs.map(({ logs, summary, ...j }) => j),
          refreshing,
        })
      }
      if (path.startsWith('/job/')) {
        const [, , id, action] = path.split('/')
        const j = jobs.find((t) => t.id === id)
        if (!j || releasing.has(j.id)) throw Error('Task unavailable')
        if (
          action &&
          ['result', 'chromium', 'webkit'].includes(action) &&
          j.initialized &&
          j.shots?.includes(action)
        ) {
          const stdout = await capture(id, action)
          res.setHeader('Content-Type', 'image/png')
          res.end(stdout)
          return
        }
        if (
          action === 'patch' &&
          j.initialized &&
          active !== j &&
          ['Complete', 'Failed', 'Cancelled', 'Paused'].includes(j.status)
        ) {
          const patch = await changes(id)
          res.setHeader('Content-Disposition', 'attachment; filename="astra-' + id + '.patch"')
          res.end(patch)
          return
        }
        if (action) throw Error('Not ready yet. Try again in a moment.')
        return send(j)
      }
      const file = path === '/' ? 'index.html' : path.slice(1)
      if (
        !/^(assets\/)?[\w.-]+\.(html|svg|js|css|woff2|webmanifest)$/.test(file) ||
        !existsSync('dist/' + file)
      ) {
        res.writeHead(404).end()
        return
      }
      res.setHeader(
        'Content-Type',
        (
          {
            js: 'text/javascript',
            html: 'text/html',
            css: 'text/css',
            svg: 'image/svg+xml',
            woff2: 'font/woff2',
            webmanifest: 'application/manifest+json',
          } as any
        )[file.split('.').pop()!],
      )
      reply(readFileSync('dist/' + file))
      return
    }
    if (
      req.method !== 'POST' ||
      path !== '/api' ||
      req.headers.origin !== expected ||
      req.headers['content-type'] !== 'application/json'
    ) {
      res.writeHead(403).end()
      return
    }
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 50000) throw Error('Request too large')
    }
    const d = JSON.parse(body)
    if (power && d.action === 'pair') return send({ url: power.config.url, key: power.config.owner })
    if (power?.stopping) throw Error('The server is going to sleep. Try again in a minute.')
    if (budgetSpent() && ['keep', 'resume', 'add'].includes(d.action))
      throw Error('Estimated monthly budget reached. New starts are paused.')
    if (power && d.action === 'keep') {
      power.keep()
      void powerSync()
      return send({ ok: true })
    }
    if (power && d.action === 'shutdown') {
      await shutdown()
      return send({ ok: true })
    }
    if (d.action === 'refresh') {
      fetched = 0
      await refresh()
      return send(h)
    }
    if (d.action === 'notify') {
      const added = device(d.subscription)
      setDevices([...devices.filter((x) => x.endpoint !== added.endpoint), added].slice(-10))
      if (d.test === true)
        void tell([added], {
          title: 'Notifications are on',
          body: 'You’ll hear from Nightshift when everything is finished.',
          url: '/',
        })
    } else if (d.action === 'unnotify') {
      setDevices(devices.filter((x) => x.endpoint !== d.endpoint))
    } else if (d.action === 'pause') {
      power?.touch()
      h.paused = !!d.value
      save('paused', h.paused)
    } else if (d.action === 'options') {
      chosen = settings(d)
      save('options', chosen)
    } else if (d.action === 'add') {
      head()
      return send({ id: submit(d) })
    } else {
      const j = jobs.find((j) => j.id === d.id)
      if (!j || releasing.has(j.id)) throw Error('Task unavailable')
      if (
        d.action === 'release' &&
        active !== j &&
        j.initialized &&
        ['Cancelled', 'Complete', 'Failed'].includes(j.status)
      ) {
        releasing.add(j.id)
        try {
          await promisify(execFile)('docker', ['volume', 'rm', volume(j.id)])
        } finally {
          releasing.delete(j.id)
        }
        j.shots = []
        j.initialized = false
        j.released = true
        log(j, 'Workspace removed')
      } else if (d.action === 'cancel' && ['Paused', 'Queued', 'Waiting', 'Running'].includes(j.status)) {
        j.status = 'Cancelled'
        log(j, 'Cancelled by user')
        if (active === j) controller?.abort()
      } else if (
        d.action === 'resume' &&
        !j.released &&
        ['Failed', 'Paused', 'Cancelled', 'Waiting'].includes(j.status) &&
        active !== j
      ) {
        power?.touch()
        j.status = 'Queued'
        j.repaired = j.interrupted = false
        j.due = Date.now()
        log(j, 'Resuming from retained workspace')
      } else throw Error('Task state changed')
    }
    send({ ok: true })
  } catch (e) {
    res.statusCode = 400
    send({ error: String(e).slice(0, 350) })
  }
})
server.listen(port, '127.0.0.1', async () => {
  console.log('Astra http://127.0.0.1:' + port)
  for (const j of jobs)
    if (j.status === 'Running') {
      await stop(j.id)
      // Pick up once by itself, for example after the daily shutdown. Twice means something is wrong.
      j.status = j.interrupted ? 'Paused' : 'Queued'
      log(
        j,
        j.interrupted
          ? 'Interrupted again. Review partial work before resuming.'
          : 'The server restarted. Continuing from the saved files.',
      )
      if (j.interrupted) holdSeries(j, 'Paused because an earlier piece was interrupted twice.')
      j.interrupted = true
      persist(j)
      announce(j)
    }
  if (power) {
    // Report in and collect phone tasks first. Checking every sign-in takes much longer.
    await pull()
    await powerSync()
    setInterval(() => void powerSync(), 30000)
  }
  await refresh()
  setInterval(tick, 1000)
  let watched = 0
  setInterval(() => {
    // A task can run for hours, and its usage should be seen going down. Each reading takes a few seconds.
    if (active) {
      if (!active.phase?.startsWith(names.claude) || Date.now() - watched < 590000) return
      watched = Date.now()
      void watchClaude(h)
      return
    }
    // A check starts several containers and new tasks wait for it, so repeat it often only while no agent is ready.
    if (!h.available.length || Date.now() - (h.checkedAt ?? 0) > 290000) void refresh()
  }, 60000)
})
