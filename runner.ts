import { parseClaudeUsage, usageCommand } from './claudeUsage.ts'
import { readFileSync } from 'node:fs'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { agents, route, names, type Agent, type Job, type Health } from './shared.ts'
const exec = promisify(execFile)
export const image = 'astra-worker'
const base = [
  'run',
  '--rm',
  '--cap-drop=ALL',
  '--security-opt=no-new-privileges',
  '--pids-limit=512',
  '--shm-size=1g',
]
const home = (a: Agent) => ['-v', 'astra-' + a + ':/home/node']
export const volume = (id: string) => 'astra-work-' + id
export async function probe(h: Health) {
  h.worker = await exec('docker', ['image', 'inspect', image], { timeout: 8000 }).then(
    () => true,
    () => false,
  )
  if (!h.worker) {
    h.available = []
    return
  }
  h.windows ??= {}
  const ready = await Promise.all(
    agents.map(async (a) => {
      try {
        const args = {
          claude: ['claude', 'auth', 'status', '--json'],
          codex: ['codex', 'login', 'status'],
          agy: ['agy', 'login', '--status'],
        }[a]
        const run = (cmd: string[]) =>
          exec('docker', [...base, ...home(a), image, ...cmd], { timeout: 20000 })
        const r = await run(args)
        if (a === 'claude' && JSON.parse(r.stdout).authMethod !== 'claude.ai') return false
        if (a === 'claude') {
          const windows = await run(['bash', '-c', usageCommand]).then(
            (r) => parseClaudeUsage(r.stdout),
            () => [],
          )
          h.windows!.claude = windows
          for (const w of windows)
            if (w.left === 0)
              h.limits.claude = Math.max(h.limits.claude || 0, w.reset || Date.now() + 1800000)
        }
        if (a === 'codex' && !/using ChatGPT/i.test(r.stderr + r.stdout)) return false
        if (a === 'codex') {
          const info = await run([
            'node',
            '--input-type=module',
            '-e',
            readFileSync('quota.mjs', 'utf8'),
          ]).then(
            (r) => JSON.parse(r.stdout),
            () => null,
          )
          h.catalog = info?.models
          if (info?.efforts) h.efforts = info.efforts
          const windows = [info?.limits?.primary, info?.limits?.secondary].filter(Boolean)
          h.windows!.codex = windows.map((w) => ({
            label: w.windowDurationMins === 10080 ? 'Weekly' : w.windowDurationMins / 60 + ' hours',
            left: 100 - w.usedPercent,
            reset: w.resetsAt * 1000,
          }))
          h.codex = windows.length ? Math.min(...windows.map((w) => 100 - w.usedPercent)) : undefined
          for (const w of windows)
            if (w.usedPercent >= 100)
              h.limits.codex = Math.max(h.limits.codex || 0, w.resetsAt * 1000 || Date.now() + 1800000)
        }
        if (a === 'agy') {
          const buckets = JSON.parse((await run(['agy', 'usage', '--json'])).stdout).command.data.groups[0]
            .buckets
          h.windows!.agy = buckets.map((b: any) => ({
            label: b.window === 'weekly' ? 'Weekly' : b.window === '5h' ? '5 hours' : b.window,
            left: b.remaining_fraction * 100,
            reset: Date.parse(b.reset_time),
          }))
          h.remaining = Math.min(...buckets.map((b: any) => b.remaining_fraction)) * 100
          for (const b of buckets)
            if (b.remaining_fraction <= 0)
              h.limits.agy = Math.max(h.limits.agy || 0, Date.parse(b.reset_time))
        }
        return true
      } catch {
        return false
      }
    }),
  )
  h.checkedAt = Date.now()
  h.available = agents.filter((_, i) => ready[i])
}
export function cli(a: Agent, m: string, p: string, effort?: string) {
  if (a === 'agy' && effort && /^gemini-(helium|4-hydrogen)-(low|medium|high|xhigh)$/.test(m)) {
    m = m.replace(/-[^-]+$/, '-' + effort)
    effort = undefined
  }
  const flags = effort
    ? a === 'codex'
      ? ['-c', 'model_reasoning_effort="' + effort + '"']
      : ['--effort', effort]
    : []
  const model = m === 'default' ? [] : ['--model', m]
  if (a === 'codex')
    return ['codex', 'exec', '--dangerously-bypass-approvals-and-sandbox', ...model, ...flags, p]
  return [a, '--dangerously-skip-permissions', ...model, ...flags, '-p', p]
}
export const stop = async (id: string) => {
  await exec('docker', ['rm', '-f', 'astra-' + id], { timeout: 12000 }).catch(() => {})
}
export function docker(
  j: Job,
  signal: AbortSignal,
  step: (s: string) => void,
  cmd: string[],
  a?: Agent,
  input?: Buffer,
) {
  signal.throwIfAborted()
  return new Promise<string>((resolve, reject) => {
    const child = spawn('docker', [
      ...base,
      '--name',
      'astra-' + j.id,
      '-v',
      volume(j.id) + ':/work',
      ...(a ? home(a) : []),
      '-i',
      image,
      ...cmd,
    ])
    let out = '',
      err = ''
    // Docker may not have reserved the container name when cancellation arrives.
    let closed = false
    let stopping: Promise<void> | undefined
    const abort = () => {
      stopping ??= (async () => {
        while (!closed) {
          await stop(j.id)
          if (!closed) await new Promise((resolve) => setTimeout(resolve, 250))
        }
      })()
    }
    signal.addEventListener('abort', abort, { once: true })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    function record(b: Buffer) {
      const s = b.toString().replace(/\x1b\[[\d;]*m/g, '')
      step(s.slice(-2500))
      return s
    }
    child.stdout.on('data', (b) => (out = (out + record(b)).slice(-16000)))
    child.stderr.on('data', (b) => (err = (err + record(b)).slice(-8000)))
    child.on('error', reject)
    child.on('close', async (code) => {
      closed = true
      await stopping
      signal.removeEventListener('abort', abort)
      if (signal.aborted) reject(signal.reason)
      else if (code !== 0)
        reject(new Error((err + '\n' + out).trim().slice(-3000) || 'Worker exited ' + code))
      else resolve(out)
    })
    if (signal.aborted) abort()
  })
}
// Everything the task changed since its snapshot. Bytes, since a diff is not always valid UTF-8.
export async function changes(id: string) {
  const { stdout } = await exec(
    'docker',
    [
      'run',
      '--rm',
      '--network=none',
      '--cap-drop=ALL',
      '-v',
      volume(id) + ':/work',
      image,
      'bash',
      '-ec',
      'git add -A && git diff --cached --binary --no-ext-diff astra-base',
    ],
    { timeout: 60000, maxBuffer: 50 * 1024 * 1024, encoding: 'buffer' },
  )
  return stdout
}
export function quota(e: string) {
  return /rate.?limit|usage limit|quota (exceeded|exhausted)|out of (usage|credits)|hit your limit|resource_exhausted|too many requests/i.test(
    e,
  )
}
export type Call = (a: Agent, prompt: string) => Promise<string>
export async function collaborate(j: Job, h: Health, call: Call, log: (s: string) => void) {
  const brief =
    'Work on this task in /work. Keep all changes here. Leave .github alone. No push, deployment, billing changes, external messages or publishing. Inspect existing work before continuing. Task: ' +
    j.prompt
  let context = j.logs.slice(-8).join('\n').slice(-3000)
  const block = (a: Agent, e: unknown) => {
    if (!(e instanceof Error) || !quota(e.message)) return false
    h.limits[a] = Date.now() + 30 * 60_000
    log(names[a] + ' reached a limit. Recheck in 30 minutes.')
    return true
  }
  for (const lead of route(j, h)) {
    if (!route(j, h).includes(lead)) continue
    j.lead = lead
    log(names[lead] + ' is leading')
    try {
      const helpers = route(j, h).filter((a) => a !== lead)
      if (helpers.length) {
        const plan = await call(
          lead,
          brief +
            '\nRecent progress: ' +
            context +
            '\nInspect only. Assign a specific short task to each of ' +
            helpers.join(', ') +
            '. Return only a JSON object keyed by agent ID with string instructions. You integrate later.',
        )
        let tasks: Record<string, string> = {}
        try {
          tasks = JSON.parse(plan.slice(plan.indexOf('{'), plan.lastIndexOf('}') + 1)) ?? {}
        } catch {}
        for (const a of helpers) {
          const assignment =
            typeof tasks[a] === 'string'
              ? tasks[a]
              : 'Inspect the project and report actionable findings without edits.'
          try {
            context +=
              '\n' +
              a +
              ': ' +
              (await call(
                a,
                brief + '\nYour only assignment: ' + assignment + '\nReport your changes to ' + lead,
              ))
          } catch (e) {
            if (!block(a, e)) throw e
          }
        }
      }
      j.summary = (
        await call(
          lead,
          brief +
            '\nYou own implementation and verification. Finish the task and summarize the results. Inspect the current diff and reconcile any prior work.\n' +
            context.slice(-6000),
        )
      ).slice(-5000)
      return true
    } catch (e) {
      if (!block(lead, e)) throw e
      context += '\nPrevious lead stopped. Inspect partial edits in /work before proceeding.'
    }
  }
  return false
}
