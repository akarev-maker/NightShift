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
  // Plain output stays silent until Claude is done, which can take an hour.
  const live = a === 'claude' ? ['--output-format', 'stream-json', '--verbose'] : []
  return [a, '--dangerously-skip-permissions', ...live, ...model, ...flags, '-p', p]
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
      err = '',
      rest = '',
      answer: string | undefined,
      failed = false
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
    function record(text: string) {
      const s = text.replace(/\x1b\[[\d;]*m/g, '')
      step(s.slice(-2500))
      return s
    }
    function follow(line: string) {
      const s = claudeStep(line)
      if (s.log) out = (out + record(s.log) + '\n').slice(-16000)
      if (s.answer !== undefined) {
        answer = s.answer
        failed = !!s.failed
      }
    }
    child.stdout.setEncoding('utf8').on('data', (s: string) => {
      if (a !== 'claude') {
        out = (out + record(s)).slice(-16000)
        return
      }
      const lines = (rest + s).split('\n')
      rest = lines.pop()!
      lines.forEach(follow)
    })
    child.stderr.setEncoding('utf8').on('data', (s: string) => (err = (err + record(s)).slice(-8000)))
    child.on('error', reject)
    child.on('close', async (code) => {
      closed = true
      follow(rest)
      await stopping
      signal.removeEventListener('abort', abort)
      if (signal.aborted) reject(signal.reason)
      else if (code !== 0 || failed) {
        // The reason can be at the end of either one.
        const why = [err, answer ?? out].map((s) => s.trim().slice(-2400)).filter(Boolean)
        reject(new Error(why.join('\n') || 'Worker exited ' + code))
      } else resolve(answer ?? out)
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
// Claude reports each step as a line of JSON. This keeps what is worth reading and the final answer.
export function claudeStep(line: string): { log?: string; answer?: string; failed?: boolean } {
  let e: any
  try {
    e = JSON.parse(line)
  } catch {
    return line.trim() ? { log: line } : {}
  }
  if (e?.type === 'result')
    return { answer: String(e.result ?? e.errors?.join('\n') ?? e.subtype), failed: !!e.is_error }
  if (e?.type !== 'assistant') return {}
  const log = (e.message?.content ?? [])
    .map((c: any) => {
      if (c.type === 'text') return c.text
      if (c.type !== 'tool_use') return ''
      const { file_path, command, pattern, description } = c.input ?? {}
      const about = String(file_path ?? command ?? pattern ?? description ?? '').replace('/work/', '')
      return c.name + (about && ' · ' + about.slice(0, 200))
    })
    .filter(Boolean)
    .join('\n')
  return log ? { log } : {}
}
export function quota(e: string) {
  return /rate.?limit|usage limit|(hit|reached) your ([\w-]+ ){0,3}limit|quota (limit|reached|exceeded|exhausted)|exhausted your (quota|capacity)|out of (usage|credits|quota)|resource_exhausted|too many requests/i.test(
    e,
  )
}
export type Call = (a: Agent, prompt: string) => Promise<string>
// Every call is a new chat, so these are repeated each time. Keep them short.
const rules = `You are a Nightshift agent, running unattended in a fresh chat. /work is a private copy of the project.
- Read AGENTS.md first if there is one, then only the files that it or this task points to.
- Nightshift saves your work. Do not commit, push, deploy, publish, message anyone or change billing, even if the project's own instructions say to. Leave .github alone.
- Spend usage carefully. Do not start subagents. Search before opening files, read only the parts of long files you need, and keep command output short.`
const building = `
- Run only the tests for what you changed. Nightshift runs the project's wider checks afterwards without using AI and sends back any failure. Another agent may review your changes, so do not arrange a review.
- If the change can be seen on screen, check it the way a user would: open it in Chromium with Playwright, take one screenshot, look at it and fix what is wrong. The browsers are installed.
- If the task is open, such as "continue", take the first unfinished item in the project's next steps and finish one piece of it that works on its own. Leave the rest for the next chat.
- Before you finish, update the project's progress notes so the next chat can continue from them alone: what works now, what you did not verify and the next step. Edit what is there instead of adding a log.
- End your final message with a short summary, then one last line that starts with "Title: " and says what changed in under 70 characters.`
// Reviewing prose is not worth a second chat.
export function needsReview(patch: Buffer) {
  const files = [...patch.toString('latin1').matchAll(/^diff --git a\/.+ b\/(.+)$/gm)].map((m) => m[1])
  return files.some((f) => !/\.(md|txt)"?$/i.test(f))
}
export async function collaborate(
  j: Job,
  h: Health,
  call: Call,
  log: (s: string) => void,
  diff: () => Promise<Buffer>,
) {
  // Tries agents in order. One that hits its limit is skipped, and the next takes over its files.
  async function relay(prompt: (takeover: boolean) => string, lead: boolean, skip?: Agent) {
    let takeover = false
    for (const a of route(j, h)) {
      if (a === skip) continue
      const resumed = takeover || (lead && !!j.lead)
      if (lead) j.lead = a
      try {
        return await call(a, prompt(resumed))
      } catch (e) {
        if (!(e instanceof Error) || !quota(e.message)) throw e
        h.limits[a] = Date.now() + 30 * 60_000
        log(names[a] + ' reached a limit. Recheck in 30 minutes.')
        takeover = true
      }
    }
  }
  function report(text: string) {
    const title = [...text.matchAll(/^[\s*_#>-]*Title:[\s*_`"]*(.+?)[\s*_`".]*$/gim)].at(-1)
    if (title) j.title = title[1].slice(0, 100)
    j.summary = text
      .replace(/^[\s*_#>-]*Title:.*$/gim, '')
      .trim()
      .slice(-5000)
  }
  const task = '\n\nTask: ' + j.prompt
  if (!j.built) {
    const text = await relay(
      (takeover) =>
        rules +
        building +
        (takeover
          ? '\n\nThis task was already started. Inspect the changes in /work before continuing. Recent log:\n' +
            j.logs.slice(-8).join('\n').slice(-2000)
          : '') +
        task,
      true,
    )
    if (text === undefined) return false
    report(text)
    j.built = true
  }
  if (!j.reviewed) {
    if (needsReview(await diff())) {
      log('Reviewing the changes')
      // A review that breaks should not throw away finished work. Cancellation is handled by the caller.
      const text = await relay(
        () =>
          rules +
          `
- Review only. Do not edit files. Another agent made the staged changes in /work for the task below.
- Start with: git diff --cached --stat astra-base. Then read the parts that matter with: git diff --cached astra-base -- <path>.
- Look for defects a player or user would hit, missed parts of the task, tests that would pass without the behavior, and broken existing data. Skip style.
- If nothing needs fixing, reply with only: NO FINDINGS. Otherwise list at most five, each with the file, line and how it fails.` +
          task,
        false,
        j.lead,
      ).catch((e) => {
        log('Review stopped: ' + String(e).slice(-300))
        return undefined
      })
      if (text === undefined) log('No second agent was available, so this was not reviewed.')
      else if (/\bNO FINDINGS\b/.test(text)) log('The review found nothing to fix.')
      else j.findings = 'A reviewer found these possible problems:\n' + text.slice(-5000)
    }
    j.reviewed = true
  }
  if (j.findings) {
    const text = await relay(
      () =>
        rules +
        building +
        '\n- The changes for the task below are already in /work. See them with: git diff astra-base. Fix the confirmed problems listed here and nothing else. Your summary and title should describe the whole change.\n\n' +
        j.findings +
        task,
      true,
    )
    if (text === undefined) return false
    report(text)
    j.findings = undefined
  }
  return true
}
