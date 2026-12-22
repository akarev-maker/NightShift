import { app } from '@azure/functions'
import { BlobServiceClient } from '@azure/storage-blob'
import { ManagedIdentityCredential } from '@azure/identity'
import { cutOff, initial, meter, record, silent } from './ledger.js'
import { timingSafeEqual } from 'node:crypto'
const env = process.env,
  credential = new ManagedIdentityCredential()
const tokenOK = (supplied, expected) =>
  !!expected &&
  supplied?.length === 64 &&
  /^[a-f0-9]+$/.test(supplied) &&
  timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const container = () =>
  BlobServiceClient.fromConnectionString(env.AzureWebJobsStorage).getContainerClient('nightshift')
// The picture an agent took of its work, so the owner can see it without waking the server.
async function picture({ id, data }) {
  if (!/^[a-f0-9-]{36}$/.test(id)) return { error: 'Invalid task ID' }
  const c = container(),
    b = c.getBlockBlobClient('shot-' + id)
  if (data === undefined)
    return (await b.exists()) ? { data: (await b.downloadToBuffer()).toString('base64') } : {}
  if (String(data).length > 4e6) return { error: 'Picture too large' }
  await b.uploadData(Buffer.from(String(data), 'base64'))
  const all = []
  for await (const x of c.listBlobsFlat({ prefix: 'shot-' })) all.push(x)
  all.sort((x, y) => y.properties.lastModified - x.properties.lastModified)
  for (const old of all.slice(8)) await c.deleteBlob(old.name)
  return { ok: true }
}
let ready
async function state(fn) {
  const c = container()
  if (!ready) {
    await c.createIfNotExists()
    ready = true
  }
  const b = c.getBlockBlobClient('power.json')
  if (!(await b.exists()))
    await b
      .uploadData(Buffer.from(JSON.stringify(initial())), { conditions: { ifNoneMatch: '*' } })
      .catch((e) => {
        if (e.statusCode !== 409 && e.statusCode !== 412) throw e
      })
  const lease = b.getBlobLeaseClient()
  for (let i = 0; ; i++) {
    try {
      await lease.acquireLease(30)
      break
    } catch (e) {
      if (i >= 14 || e.statusCode !== 409) throw e
      await delay(300)
    }
  }
  try {
    const s = JSON.parse((await b.downloadToBuffer()).toString())
    const result = await fn(s)
    await b.uploadData(Buffer.from(JSON.stringify(s)), { conditions: { leaseId: lease.leaseId } })
    return result
  } finally {
    await lease.releaseLease()
  }
}
async function azure(action) {
  const token = await credential.getToken('https://management.azure.com/.default')
  const r = await fetch(
    'https://management.azure.com' + env.VM_ID + '/' + action + '?api-version=2024-07-01',
    {
      method: action === 'instanceView' ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + token.token },
      signal: AbortSignal.timeout(9000),
    },
  )
  if (!r.ok) throw Error('Power operation ' + action + ' returned ' + r.status)
  if (action === 'instanceView')
    return (await r.json()).statuses.find((x) => x.code.startsWith('PowerState/'))?.code.split('/')[1]
}
async function change(s, d, worker = false) {
  const now = Date.now()
  if (d.action === 'sync') {
    s.last = now
    s.deadline = d.deadline
    s.busy = !!d.busy
    s.wake = d.wake || 0
    if (Array.isArray(d.recent)) s.recent = d.recent.slice(0, 5)
    record(s, 'running', now)
    s.queue = s.queue.filter((j) => !d.ack?.includes(j.id))
    if (d.diskChange) s.diskChange = d.diskChange
    return { queue: s.queue, budget: meter(s, now) }
  }
  if (d.action === 'sleep') {
    if (s.queue.length) return { blocked: true }
    await azure('deallocate')
    s.stopRequested = now
    s.wake = d.wake || 0
    s.busy = false
    return { accepted: true }
  }
  let status = await azure('instanceView')
  record(s, status, now)
  const budget = meter(s, now)
  if (d.action === 'timer') {
    if (status === 'running' && silent(s, now)) {
      await azure('deallocate')
      s.stopRequested = now
    }
    const due = s.queue.length || (s.wake && s.wake <= now) || cutOff(s)
    if (status !== 'deallocated' || !due) return {}
  }
  if (['wake', 'timer', 'submit'].includes(d.action)) {
    if (status === 'deallocating' || (s.stopRequested && now - s.stopRequested < 120000))
      return { error: 'Shutting down. Retry in a minute.' }
    if (budget.left <= 0 || budget.remaining <= 0)
      return { error: 'Estimated budget reached. Automatic starts are paused.' }
    if (d.action === 'submit') {
      if (
        typeof d.prompt !== 'string' ||
        !d.prompt.trim() ||
        d.prompt.length > 16000 ||
        !/^\w{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(d.id) ||
        !/^[a-f0-9-]+$/.test(d.id) ||
        JSON.stringify(d.options || {}).length > 4000
      )
        return { error: 'Invalid prompt or ID' }
      const o = d.options
      if (
        o &&
        (!Array.isArray(o.team) ||
          !o.team.length ||
          !o.team.every((a) => ['claude', 'codex', 'agy'].includes(a)) ||
          !['claude', 'codex', 'agy'].every(
            (a) => typeof o.models?.[a] === 'string' && /^[\w][\w.:/-]{0,95}$/.test(o.models[a]),
          ))
      )
        return { error: 'Pair again to update model settings.' }
      if (!s.seen.includes(d.id)) {
        if (s.queue.length >= 10) return { error: 'Launch queue is full' }
        s.queue.push({ id: d.id, prompt: d.prompt, options: d.options })
        s.seen = [...s.seen.slice(-99), d.id]
      }
    }
    if (['deallocated', 'stopped'].includes(status)) {
      await azure('start')
      status = 'starting'
      record(s, status, now)
      s.last = 0
      s.busy = false
    }
  }
  return {
    status,
    budget,
    online: status === 'running' && now - s.last < 100000,
    queued: s.queue.length,
    deadline: s.deadline,
    busy: s.busy,
    wake: s.wake,
    recent: s.recent,
  }
}
const dashboard = 'https://astra-cloud.example.ts.net'
// The app calls this from its own address, on the phone or through the Mac's tunnel.
const allowed = [dashboard, 'http://127.0.0.1:4318']
const headersFor = (req) => ({
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Origin',
  ...(allowed.includes(req.headers.get('origin')) && {
    'Access-Control-Allow-Origin': req.headers.get('origin'),
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
  }),
})
app.http('power', {
  route: 'power',
  authLevel: 'anonymous',
  methods: ['POST', 'OPTIONS'],
  handler: async (req, ctx) => {
    const headers = headersFor(req)
    if (req.method === 'OPTIONS') return { status: 204, headers }
    const key = req.headers.get('authorization')?.replace(/^Bearer /, '')
    const worker = tokenOK(key, env.VM_KEY)
    if (!worker && !tokenOK(key, env.OWNER_KEY)) return { status: 403, headers }
    try {
      const d = await req.json()
      if (!(worker ? ['sync', 'sleep', 'shot'] : ['wake', 'status', 'submit', 'shot']).includes(d.action))
        return { status: 403, headers }
      if (d.action === 'shot') return { jsonBody: await picture(worker ? d : { id: d.id }), headers }
      const data = await state((s) => change(s, d, worker))
      return { jsonBody: data, headers }
    } catch (e) {
      ctx.error(
        e.name,
        e.statusCode || 'operation failed',
        e.message?.startsWith('Power operation') ? e.message : '',
      )
      return { status: 503, jsonBody: { error: 'Power service unavailable. Retry shortly.' }, headers }
    }
  },
})
// Old bookmarks and notifications lead to the app. A device that has never opened the app cannot
// show it while the server is asleep, so one that was paired here wakes the server first.
app.http('home', {
  route: 'home',
  authLevel: 'anonymous',
  methods: ['GET'],
  handler: async () => ({
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    body: `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width">
<title>Nightshift</title><body style="font:18px system-ui;margin:25vh 24px;text-align:center">
<p>Nightshift is now one app. Waking it up…</p><p><a href="${dashboard}">Open it now</a></p>
<script>
const key = localStorage.nightshiftKey
const ask = (action) =>
  fetch('/power', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  }).then((r) => r.json(), () => ({}))
async function go() {
  if (key) {
    await ask('wake')
    while (!(await ask('status')).online) await new Promise((r) => setTimeout(r, 5000))
  }
  location.replace('${dashboard}')
}
go()
</script>`,
  }),
})
app.timer('scheduled', {
  schedule: '0 */5 * * * *',
  useMonitor: false,
  handler: async () => {
    await state(async (s) => {
      if (Date.now() - (s.last || 0) > 100000) await change(s, { action: 'timer' })
    })
  },
})
