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
// Antigravity asks Google to confirm its login. Google being slow or down does not mean it signed out.
const unanswered = (e: any) =>
  e.killed || (/could not verify saved credentials/i.test(e.stderr) && !/invalid_grant/i.test(e.stderr))
const inside = (a: Agent, cmd: string[]) =>
  exec('docker', [...base, ...home(a), image, ...cmd], { timeout: 20000 })
function claudeWindows(h: Health, windows: ReturnType<typeof parseClaudeUsage>) {
  h.windows ??= {}
  h.windows.claude = windows
  for (const w of windows)
    if (w.left === 0) h.limits.claude = Math.max(h.limits.claude || 0, w.reset || Date.now() + 1800000)
}
// Reads Claude's usage next to a running task. Two programs renewing one login at the same moment could
// sign it out, so this does nothing when the login is due to renew within 15 minutes.
const settled = `node -e 'const { claudeAiOauth: o } = JSON.parse(require("fs").readFileSync(process.env.HOME + "/.claude/.credentials.json")); process.exit(o.expiresAt - Date.now() > 900000 ? 0 : 1)' || exit 1\n`
export async function watchClaude(h: Health) {
  const windows = await inside('claude', ['bash', '-c', settled + usageCommand]).then(
    (r) => parseClaudeUsage(r.stdout),
    () => [],
  )
  if (!windows.length) return
  claudeWindows(h, windows)
  h.checkedAt = Date.now()
}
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
        const run = (cmd: string[]) => inside(a, cmd)
        const r = await run(args).catch((e) => {
          if (a === 'agy' && unanswered(e)) return { stdout: '', stderr: '' }
          throw e
        })
        if (a === 'claude' && JSON.parse(r.stdout).authMethod !== 'claude.ai') return false
        if (a === 'claude') {
          const windows = await run(['bash', '-c', usageCommand]).then(
            (r) => parseClaudeUsage(r.stdout),
            () => [],
          )
          claudeWindows(h, windows)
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
          const buckets = await run(['agy', 'usage', '--json'])
            .then((r) => JSON.parse(r.stdout).command.data.groups[0].buckets as any[])
            .catch(() => [])
          h.windows!.agy = buckets.map((b) => ({
            label: b.window === 'weekly' ? 'Weekly' : b.window === '5h' ? '5 hours' : b.window,
            left: b.remaining_fraction * 100,
            reset: Date.parse(b.reset_time),
          }))
          h.remaining = buckets.length
            ? Math.min(...buckets.map((b) => b.remaining_fraction)) * 100
            : undefined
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
// Facts an agent cannot find out by itself, and what the owner cares about. How to work is up to the agent.
const rules = `You are running unattended in Nightshift, in a new chat. /work is your own copy of the project, with full access and internet. Nobody can answer questions, so decide yourself and say what you chose.
Nightshift commits /work to the project's review branch when you finish, so do not commit, push, deploy or message anyone. Leave .github and secret files alone, or none of the work can be saved.
This machine has 2 cores and 8 GB of memory. Run the tests that matter for your change. Nightshift runs the project's own check and the build afterwards.`
const seeing = `Chromium and WebKit are installed for Playwright. If the project has an npm script named look, that is the quickest way to see it running.`
const building = `

Aim for your best work, not the smallest change that passes. Project notes are context, not limits. If you see a better way, take it.

If any of it shows on screen, look at it. ${seeing} Open real screenshots of the states you changed, at the sizes people use, and click through it like someone who has never seen it. Fix what looks wrong, unclear or unfinished, then look again until you would be proud to show it. Save the one picture that best shows the result as /work/.git/nightshift.png. The owner sees it on their phone.

For an open task such as "continue", take the next item in the project's notes and finish a piece that works on its own. The next chat knows only what is in the repository, so leave the notes true: what works, what you did not verify and what comes next.

End with a short summary for the owner in plain words, then one last line that starts with "Title: " and says what changed in under 70 characters.`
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

Review only. Do not edit files. Another agent made the staged changes in /work for the task below. See them with: git diff --cached astra-base

Look for what a user would hit: defects, missed parts of the task, broken existing data, and tests that would pass without the behavior. If any of it shows on screen, run it and look. ${seeing} The builder's own picture is /work/.git/nightshift.png, if there is one. Something ugly, confusing or cut off counts as a defect. Skip code style.

If nothing needs fixing, reply with only: NO FINDINGS. Otherwise list what is worth fixing, each with where it is and how it fails.` +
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
        '\n\nThe changes for the task below are already in /work. See them with: git diff astra-base. Check each problem listed here and fix the real ones. Your summary and title should describe the whole change, and the picture should show the final result.\n\n' +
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
