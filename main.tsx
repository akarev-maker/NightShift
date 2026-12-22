import { Results } from './Results.tsx'
import { CloudBar, SleepDialog } from './CloudBar.tsx'
import { Bell, BellHelp } from './Bell.tsx'
import { looking, type Power } from './powerView.ts'
import type { Target } from './github.ts'
import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowUp,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Pause,
  Play,
  Settings2,
  GitBranch,
  History,
  Layers,
  SlidersHorizontal,
  X,
  Terminal,
  Box,
  RefreshCw,
  Inbox,
  Download,
  Square,
  Check,
  ShieldCheck,
  FolderGit2,
  CalendarClock,
} from 'lucide-react'
import '@fontsource-variable/inter'
import './style.css'
import {
  choices,
  agents,
  names,
  defaults,
  models,
  route,
  type Health,
  type Agent,
  type Job,
  type Options,
} from './shared.ts'
import { draw } from './scenery.ts'
function Mark({ a }: { a: Agent }) {
  return (
    <svg className={a} width="34" height="34" viewBox="0 0 40 40" aria-hidden>
      {a === 'claude' ? (
        Array.from({ length: 13 }, (_, i) => (
          <path
            key={i}
            transform={'rotate(' + (i * 360) / 13 + ' 20 20)'}
            d={'M18 21L18 ' + ((i % 3) + 2) + 'L22 2L21 21Z'}
            fill="#dc7751"
          />
        ))
      ) : a === 'codex' ? (
        <>
          <path fill="#1e2638" d="M20 1 37 11V29L20 39 3 29V11Z" />
          <path fill="none" stroke="#fff" strokeWidth="2.6" d="m11 14 6 6-6 6m9-1h9" />
        </>
      ) : (
        <>
          <defs>
            <linearGradient id="agy">
              <stop stopColor="#ef5450" />
              <stop offset=".32" stopColor="#f7b343" />
              <stop offset=".54" stopColor="#32bd84" />
              <stop offset=".8" stopColor="#4285ff" />
            </linearGradient>
          </defs>
          <path
            stroke="url(#agy)"
            fill="none"
            strokeWidth="6"
            strokeLinecap="round"
            d="M4 31C14 27 12 8 20 8S26 27 36 31"
          />
        </>
      )}
    </svg>
  )
}
const format = (s: string) =>
  s === 'default'
    ? 'CLI default'
    : s
        .replace('gemini-', '')
        .split('-')
        .map((w) => w[0]?.toUpperCase() + w.slice(1))
        .join(' ')
const time = (n: number) =>
  new Date(n).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
if (location.hash.length === 37) {
  sessionStorage.astra = location.hash.slice(1)
  window.history.replaceState(null, '', '/')
}
const auth = { Authorization: 'Bearer ' + (sessionStorage.astra || '') }
let touched = Date.now()
for (const event of ['pointerdown', 'pointermove', 'keydown', 'scroll', 'visibilitychange'])
  addEventListener(event, () => (touched = Date.now()), { passive: true, capture: true })
const viewing = () => looking(document.visibilityState === 'visible', touched, Date.now())
async function download(id: string) {
  const r = await fetch('/job/' + id + '/patch', { headers: auth })
  if (!r.ok) throw Error('Patch unavailable')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(await r.blob())
  a.download = 'astra-' + id + '.patch'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
async function api(path = '/api', data?: unknown) {
  const r = await fetch(
    path,
    data
      ? {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        }
      : {
          headers: viewing() ? { ...auth, 'X-Nightshift-Viewing': '1' } : auth,
          // A sleeping server never answers, so stop waiting and say so.
          signal: AbortSignal.timeout(path === '/api' ? 5000 : 20000),
        },
  )
  if (r.status === 401) throw Error('locked')
  const result = await r.json()
  if (!r.ok) throw Error(result.error || 'Connection failed')
  return result
}
type GitHubState = Target & { error: string }
type State = {
  power?: Power
  options?: Options | null
  github?: GitHubState
  phone?: string
  push: string
  health: Health
  jobs: Job[]
  refreshing: boolean
}
function percentage(n: number) {
  return (n > 0 && n < 1 ? '<1' : Math.floor(n)) + '%'
}
function countdown(reset: number) {
  const mins = Math.ceil((reset - Date.now()) / 60000)
  if (!reset) return 'Reset unknown'
  if (mins <= 0) return 'Awaiting update'
  if (mins >= 1440)
    return 'Resets in ' + Math.floor(mins / 1440) + 'd ' + Math.floor((mins % 1440) / 60) + 'h'
  return 'Resets in ' + (mins >= 60 ? Math.floor(mins / 60) + 'h ' : '') + (mins % 60) + 'm'
}
function Usage({ health, agent, open }: { health: Health; agent: Agent; open: () => void }) {
  const windows = health.windows?.[agent]
  if (!health.available.includes(agent)) return null
  return (
    <button className="meters" onClick={open} aria-label={names[agent] + ' usage details'}>
      {['5 hours', 'Weekly'].map((label) => {
        const w = windows?.find((w) => w.label === label || (label === '5 hours' && w.label === '5h'))
        const valid = w && Number.isFinite(w.left)
        return (
          <span className="meter" key={label}>
            <span>
              {label}
              <b>{valid ? percentage(w.left) + ' left' : '—'}</b>
            </span>
            <span className="track">
              <i
                style={{
                  width: (valid ? Math.max(w.left > 0 ? 1 : 0, w.left) : 0) + '%',
                  background: valid && w.left < 15 ? '#bb621d' : '#516ee6',
                }}
              />
            </span>
            <span title={w?.reset ? time(w.reset) : undefined}>
              {valid ? countdown(w.reset) : 'Unavailable'}
            </span>
          </span>
        )
      })}
    </button>
  )
}
function App() {
  const [locked, secure] = useState(false),
    [state, set] = useState<State>(),
    [offline, disconnected] = useState(false),
    [modal, show] = useState(''),
    [job, inspect] = useState<Job>(),
    [history, archive] = useState(false)
  const [config, edit] = useState<Options>(() => {
    const opts: Options = JSON.parse(localStorage.options || 'null') || defaults
    const level = opts.models.agy.match(/^gemini-(?:helium|4-hydrogen)-(low|medium|high|xhigh)$/)?.[1]
    if (level && !opts.effort?.agy) return { ...opts, effort: { ...opts.effort, agy: level } }
    return opts
  })
  const [prompt, write] = useState(localStorage.draft || ''),
    [date, schedule] = useState(''),
    [err, report] = useState(''),
    [busy, lock] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null),
    dialog = useRef<HTMLDialogElement>(null)
  // The server keeps one set of agent settings for every device. Take them on opening or coming back.
  const settled = useRef(false),
    syncing = useRef(false)
  async function sync() {
    if (document.hidden) return
    syncing.current = true
    try {
      const next: State = await api()
      set(next)
      disconnected(false)
      if (next.power) localStorage.launcher = next.power.launcher
      if (!settled.current) {
        settled.current = true
        if (next.options) edit(next.options)
        else await api('/api', { ...config, action: 'options' }).catch(() => {})
      }
    } catch (e) {
      secure(String(e).includes('locked'))
      disconnected(true)
    } finally {
      syncing.current = false
    }
  }
  function tune(next: Options) {
    settled.current = true
    edit(next)
    api('/api', { ...next, action: 'options' }).catch((e) => report(String(e)))
  }
  useEffect(() => {
    sync()
    const t = setInterval(() => syncing.current || sync(), 2300)
    const back = () => {
      if (document.hidden) settled.current = false
      else sync()
    }
    document.addEventListener('visibilitychange', back)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  useEffect(() => {
    if (!canvas.current) return
    const paint = () => draw(canvas.current!)
    paint()
    window.addEventListener('resize', paint)
    return () => window.removeEventListener('resize', paint)
  }, [!!state])
  useEffect(() => {
    localStorage.options = JSON.stringify(config)
  }, [config])
  useEffect(() => {
    localStorage.draft = prompt
  }, [prompt])
  useEffect(() => {
    if (!modal) {
      dialog.current?.close()
      return
    }
    dialog.current?.showModal()
    if (!modal.startsWith('job/')) return
    let live = true
    const load = () =>
      !document.hidden &&
      api('/' + modal)
        .then((j) => {
          if (live) inspect(j)
        })
        .catch(() => report('Could not load task'))
    load()
    let t = setInterval(load, 1700)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [modal])
  if (locked)
    return <p className="loading">Open Astra.command in your Astra folder to unlock this workspace.</p>
  if (!state)
    return offline && localStorage.launcher ? (
      <div className="loading">
        <h1>The server is asleep</h1>
        <p>Start it from the launcher. You can also read recent results or send a task there.</p>
        <a href={localStorage.launcher}>Open launcher</a>
        <p>If the server is on, check that Tailscale is connected.</p>
      </div>
    ) : (
      <p className="loading">{offline ? 'Reconnecting to Astra…' : 'Opening Nightshift…'}</p>
    )
  const { jobs, health: h } = state,
    ready = route(config, h),
    list = jobs.filter((j) => history === ['Complete', 'Failed', 'Cancelled'].includes(j.status))
  const change = async (action: string, fields: Record<string, unknown> = {}) => {
    if (busy) return
    lock(true)
    report('')
    try {
      const data = await api('/api', { ...fields, action })
      if (action === 'add') {
        if (!fields.check) {
          write('')
          schedule('')
        }
        archive(false)
        inspect(undefined)
        show('job/' + data.id)
      }
      if (['resume', 'cancel', 'release'].includes(action)) {
        show('')
        archive(false)
      }
      await sync()
    } catch (e) {
      report(String(e))
    } finally {
      lock(false)
    }
  }
  async function pair() {
    try {
      const { link } = await api('/api', { action: 'pair' })
      location.assign(link + '&options=' + encodeURIComponent(JSON.stringify(config)))
    } catch {
      report('Pairing failed. Check the cloud connection.')
    }
  }
  const send = () => prompt.trim() && change('add', { ...config, prompt, due: Date.parse(date) })
  const update = (a: Agent, v: string) =>
    tune({ ...config, effort: { ...config.effort, [a]: '' }, models: { ...config.models, [a]: v } })
  const family = (m: string) =>
    m.replace(/^(gemini-(?:helium|4-hydrogen))-(?:low|medium|high|xhigh)$/, '$1')
  const builtin = (a: Agent) => a === 'agy' && family(config.models[a]) !== config.models[a]
  const status = (a: Agent) =>
    !config.team.includes(a)
      ? 'Off'
      : !h.worker
        ? 'Worker offline'
        : !h.available.includes(a)
          ? 'Connect'
          : !ready.includes(a)
            ? 'Cooling down'
            : a === 'codex' && h.codex != null
              ? Math.floor(h.codex) + '% left'
              : a === 'agy' && h.remaining != null
                ? (h.remaining > 0 && h.remaining < 1 ? '<1' : Math.floor(h.remaining)) + '% left'
                : a === 'claude' && h.windows?.claude?.length
                  ? Math.min(...h.windows.claude.map((w) => w.left)) + '% left'
                  : 'Signed in'
  return (
    <>
      <header>
        <canvas ref={canvas} aria-hidden />
        <div className="wrap">
          <nav>
            <div className="brand">
              <svg width="33" height="33" viewBox="0 0 64 64">
                <path
                  fill="white"
                  d="M30 2Q32 28 60 32Q32 35 30 62Q28 35 2 32Q28 28 30 2M51 4Q51 13 60 14Q51 15 51 24Q50 15 42 14Q50 13 51 4"
                />
              </svg>
              Nightshift
            </div>
            <div className="tabs">
              {['Workspace', 'History'].map((s, i) => (
                <button key={s} className={history === !!i ? 'chosen' : ''} onClick={() => archive(!!i)}>
                  {i ? <History /> : <Layers />}
                  {s}
                </button>
              ))}
            </div>
            <button className="server" onClick={() => show('Settings')} aria-label="Settings">
              <i className={!offline && h.worker ? 'green' : ''} />
              <span>{offline ? 'Disconnected' : h.worker ? 'Worker online' : 'Worker offline'}</span>
              <Settings2 />
            </button>
          </nav>
          <h1>{history ? 'Task history' : 'What should we build?'}</h1>
          {!history && (
            <section className="compose">
              <textarea
                value={prompt}
                maxLength={16000}
                aria-label="Task prompt"
                placeholder="Describe a task, or type “continue” to work from the project’s notes…"
                onChange={(e) => write(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
                }}
              />
              <div className="tools">
                <button onClick={() => show('Project')}>
                  <FolderGit2 />
                  {h.project}
                  <ChevronDown />
                </button>
                <button className="branch" onClick={() => show('Project')}>
                  <GitBranch />
                  {h.branch || 'HEAD'}
                </button>
                <button
                  className={'schedule ' + (date ? 'on' : '')}
                  aria-label="Schedule task"
                  onClick={() => show('Run options')}
                >
                  <CalendarClock />
                  {date && <span>{time(Date.parse(date))}</span>}
                </button>
                <button aria-label="Run options" onClick={() => show('Run options')}>
                  <SlidersHorizontal />
                  {config.qa && 'QA'}
                </button>
                <button
                  className="primary"
                  disabled={!prompt.trim() || busy || offline || !h.ref}
                  aria-label="Queue task"
                  onClick={send}
                >
                  <span>{date ? 'Schedule' : ready.length && !h.paused ? 'Run task' : 'Queue task'}</span>
                  <ArrowUp />
                </button>
              </div>
            </section>
          )}
        </div>
      </header>
      <main className={'wrap ' + (history ? 'past' : '')}>
        {state.power ? (
          <CloudBar
            power={state.power}
            offline={offline}
            busy={busy}
            keep={() => change('keep')}
            stop={() => show('Shut down the server?')}
            pair={pair}
          />
        ) : (
          offline && <p role="alert">Reconnecting to the server…</p>
        )}
        {!history && (
          <>
            <div className="heading">
              <h2>Agent team</h2>
              <button className="quiet" onClick={() => show('Routing')}>
                <GitBranch />
                Auto routing
                <ChevronRight />
              </button>
            </div>
            <section className="team">
              {agents.map((a, i) => (
                <article key={a}>
                  <div className="row">
                    <Mark a={a} />
                    <div>
                      <strong>{names[a]}</strong>
                      <small>
                        {(ready[0] || config.team[0]) === a
                          ? 'Builds'
                          : ready[1] === a
                            ? 'Reviews'
                            : 'Backup'}
                      </small>
                    </div>
                    <button
                      className={'badge ' + (ready.includes(a) ? 'good' : '')}
                      onClick={() => show(names[a])}
                    >
                      {status(a)}
                    </button>
                  </div>
                  <div className="settings">
                    <div className="select">
                      <select
                        aria-label={names[a] + ' model'}
                        value={builtin(a) ? family(config.models[a]) : config.models[a]}
                        onChange={(e) =>
                          e.target.value === 'custom'
                            ? show(names[a])
                            : a === 'agy' && ['gemini-helium', 'gemini-4-hydrogen'].includes(e.target.value)
                              ? tune({
                                  ...config,
                                  models: { ...config.models, agy: e.target.value + '-high' },
                                  effort: { ...config.effort, agy: 'high' },
                                })
                              : update(a, e.target.value)
                        }
                      >
                        {[
                          ...new Set(
                            [
                              ...(a === 'codex' && h.catalog?.length
                                ? ['default', ...h.catalog]
                                : models[a]),
                              config.models[a],
                            ].map((m) => (a === 'agy' ? family(m) : m)),
                          ),
                        ].map((m) => (
                          <option key={m} value={m}>
                            {format(m)}
                          </option>
                        ))}
                        <option value="custom">Custom model…</option>
                      </select>
                      <ChevronDown />
                    </div>
                    <div className="select effort">
                      <select
                        aria-label={names[a] + ' effort'}
                        value={config.effort?.[a] || (builtin(a) ? config.models[a].split('-').at(-1) : '')}
                        disabled={!choices(a, config.models[a], h).length}
                        onChange={(e) =>
                          tune({
                            ...config,
                            models: builtin(a)
                              ? { ...config.models, agy: family(config.models.agy) + '-' + e.target.value }
                              : config.models,
                            effort: { ...config.effort, [a]: e.target.value },
                          })
                        }
                      >
                        {!builtin(a) && (
                          <option value="">
                            Effort · {choices(a, config.models[a], h).length ? 'Auto' : 'Fixed'}
                          </option>
                        )}
                        {choices(a, config.models[a], h).map((level) => (
                          <option value={level} key={level}>
                            Effort · {format(level)}
                          </option>
                        ))}
                      </select>
                      <ChevronDown />
                    </div>
                  </div>
                  <Usage agent={a} health={h} open={() => show(names[a])} />
                  {i < 2 && <ArrowRight className="arrow" />}
                </article>
              ))}
            </section>
            {h.checkedAt && (
              <p className="checked">
                Usage checked{' '}
                {new Date(h.checkedAt).toLocaleTimeString(undefined, {
                  hour: 'numeric',
                  minute: '2-digit',
                })}{' '}
                ·{' '}
                {state.refreshing
                  ? 'Updating…'
                  : jobs.some((j) => j.status === 'Running')
                    ? 'Updates after this task'
                    : 'Updates every 5 minutes while idle'}
              </p>
            )}
          </>
        )}
        <div className="heading">
          <h2>
            {history ? 'Past tasks' : 'Task queue'} <em>{list.length}</em>
          </h2>
          {!history && (
            <div className="toggles">
              <Bell
                serverKey={state.push}
                post={(data) => api('/api', data)}
                help={() => show('Notifications')}
                fail={report}
              />
              <button className="quiet" onClick={() => change('pause', { value: !h.paused })}>
                {h.paused ? <Play /> : <Pause />}
                {h.paused ? 'Resume queue' : 'Pause queue'}
              </button>
            </div>
          )}
        </div>
        <section className="queue">
          {!list.length ? (
            <div className="empty">
              <Inbox />
              <div>
                <strong>{history ? 'No past tasks' : h.paused ? 'Queue paused' : 'Queue is empty'}</strong>
                <small>
                  {history
                    ? 'Finished tasks will appear here.'
                    : 'Add a prompt above or check your project setup.'}
                </small>
              </div>
              {!history && (
                <button className="outline" onClick={() => show('Project')}>
                  <Terminal />
                  Check project
                </button>
              )}
            </div>
          ) : (
            list.map((j) => (
              <button
                key={j.id}
                className="task"
                onClick={() => {
                  inspect(undefined)
                  show('job/' + j.id)
                }}
              >
                <Box />
                <div>
                  <strong>{j.title || j.prompt}</strong>
                  <small>
                    {time(j.due)} · {j.check ? 'Project check' : j.lead ? names[j.lead] : 'Auto routing'}
                  </small>
                </div>
                <span className={'pill ' + j.status}>{j.status}</span>
                <ChevronRight />
              </button>
            ))
          )}
        </section>
        <footer>
          <ShieldCheck />
          Docker isolation <span>·</span> Subscription logins only
        </footer>
      </main>
      <dialog
        ref={dialog}
        onCancel={() => show('')}
        onClick={(e) => {
          if (e.target === dialog.current) show('')
        }}
      >
        <div className="inner">
          <div className="heading">
            <h2>{modal.startsWith('job/') ? 'Task details' : modal}</h2>
            <button aria-label="Close" onClick={() => show('')}>
              <X />
            </button>
          </div>
          {modal === 'Shut down the server?' && state.power && (
            <SleepDialog
              power={state.power}
              busy={busy}
              cancel={() => show('')}
              stop={() => change('shutdown').then(() => show(''))}
            />
          )}
          {modal === 'Notifications' && <BellHelp />}
          {modal === 'Project' && (
            <>
              <h3>
                {h.project} · {h.branch}
              </h3>
              <p>
                {!h.ref
                  ? 'No Git project configured. Set ASTRA_REPO and restart.'
                  : state.github
                    ? `Each task starts from the newest ${state.github.branch} work plus anything new on ${state.github.base}. If it builds and opens in both browsers, it’s added to ${state.github.branch}. Your ${state.github.base} branch is never changed.`
                    : 'Each task gets a private copy of commit ' +
                      h.ref.slice(0, 8) +
                      '. Finished work stays here until you download it. GitHub isn’t connected.'}
              </p>
              {state.github?.error && <p role="alert">{state.github.error}</p>}
              {state.github && (
                <a
                  className="outline"
                  href={`${state.github.web}/compare/${state.github.base}...${state.github.branch}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <GitBranch />
                  Review {state.github.branch} on GitHub
                </a>
              )}
              <p>Build the project and capture Mossgate in Chromium and WebKit without using AI quota.</p>
              <button
                disabled={!h.worker || !h.ref || busy}
                className="primary"
                onClick={() =>
                  change('add', { ...defaults, check: true, prompt: 'Browser and build check' })
                }
              >
                <Play />
                Run project check
              </button>
            </>
          )}
          {modal === 'Routing' && (
            <>
              <p>
                The first agent with usage left builds the task. A different one reviews the changes, and
                the builder only comes back if there is something to fix. If an agent hits its limit, the
                next one takes over its files. Every step is a new chat to save usage.
              </p>
              {agents.map((a) => (
                <label key={a}>
                  <Mark a={a} />
                  {names[a]}
                  <input
                    type="checkbox"
                    checked={config.team.includes(a)}
                    disabled={config.team.length === 1 && config.team.includes(a)}
                    onChange={() =>
                      tune({
                        ...config,
                        team: agents.filter((x) =>
                          x === a ? !config.team.includes(x) : config.team.includes(x),
                        ),
                      })
                    }
                  />
                </label>
              ))}
              <p>If everyone is unavailable, tasks stay queued. Changes apply to new tasks.</p>
            </>
          )}
          {modal === 'Run options' && (
            <>
              <p>
                Start at a specific time on this device’s clock, or leave blank to queue immediately.{' '}
                {state.power
                  ? 'If the server is asleep it wakes up for the task, usually within five minutes.'
                  : 'The server must be awake.'}
              </p>
              <input
                aria-label="Start time"
                type="datetime-local"
                value={date}
                onChange={(e) => schedule(e.target.value)}
              />
              <label>
                Run npm run qa after implementation
                <input
                  type="checkbox"
                  checked={config.qa}
                  onChange={() => tune({ ...config, qa: !config.qa })}
                />
              </label>
              <button className="primary" onClick={() => show('')}>
                <Check />
                Done
              </button>
            </>
          )}
          {modal === 'Settings' && (
            <>
              {state.phone && <p>On Tailscale, open https://{state.phone}</p>}
              <h3>Worker · {h.worker ? 'Online' : 'Offline'}</h3>
              <p>
                Jobs use isolated Docker volumes with unattended command access. Each provider needs its own
                login inside Docker. Turn off paid overages before connecting.
              </p>
              {!h.worker && <pre>docker build -t astra-worker .</pre>}
              {agents.map((a) => (
                <button className="setting" key={a} onClick={() => show(names[a])}>
                  <Mark a={a} />
                  {names[a]}
                  <small>{status(a)}</small>
                  <ChevronRight />
                </button>
              ))}
              <button className="outline" onClick={() => change('refresh')} disabled={busy}>
                <RefreshCw />
                Refresh connections
              </button>
            </>
          )}
          {agents.map(
            (a) =>
              modal === names[a] && (
                <div key={a}>
                  <h3>{status(a)}</h3>
                  <p>
                    From the Astra folder on the server, sign in with your subscription. Disable paid
                    overages in your provider settings.
                  </p>
                  <pre>./login.sh {a}</pre>
                  {h.windows?.[a]?.map((w) => (
                    <div key={w.label} className="window">
                      <strong>{w.label}</strong> · {w.left > 0 && w.left < 1 ? '<1' : Math.floor(w.left)}%
                      remaining
                      <progress max="100" value={w.left} />
                      {!!w.reset && <small>Resets {time(w.reset)}</small>}
                    </div>
                  ))}
                  <p>
                    {h.limits[a]! > Date.now()
                      ? 'Retry after ' + time(h.limits[a]!)
                      : a === 'agy'
                        ? 'Usage shows the lowest remaining Gemini window when available.'
                        : h.windows?.[a]?.length
                          ? 'Routing uses the lowest available window.'
                          : 'Nightshift switches agents on reported usage limits. Remaining percentage unknown.'}
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      update(a, String(new FormData(e.currentTarget).get('model')))
                      show('')
                    }}
                  >
                    <p>Model ID</p>
                    <input
                      required
                      name="model"
                      aria-label="Model ID"
                      defaultValue={config.models[a]}
                      pattern="[A-Za-z0-9_][A-Za-z0-9_.:/\-]{0,95}"
                    />
                    <button className="primary">Save model</button>
                  </form>
                  <button className="outline" disabled={busy} onClick={() => change('refresh')}>
                    <RefreshCw />
                    Refresh connection
                  </button>
                </div>
              ),
          )}
          {modal.startsWith('job/') && !job && <p>Opening task…</p>}
          {modal.startsWith('job/') && job && (
            <>
              <h3>
                {job.status} · {job.ref.slice(0, 8)}
              </h3>
              {job.title && <strong>{job.title}</strong>}
              <p>{job.prompt}</p>
              {job.status === 'Queued' && (
                <p>
                  {h.paused
                    ? 'Queue paused'
                    : !h.worker
                      ? 'Start Docker and build the worker.'
                      : !job.check && !route(job, h).length
                        ? 'Connect an enabled agent to start this task.'
                        : 'Ready after ' + time(job.due)}
                </p>
              )}
              {job.commit && state.github && (
                <p>
                  <a
                    className="outline"
                    href={state.github.web + '/commit/' + job.commit}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <GitBranch />
                    Added to {state.github.branch}
                  </a>
                </p>
              )}
              <Results key={job.id} job={job} auth={auth} />
              {job.logs.length > 0 && (
                <details open={job.status !== 'Complete'}>
                  <summary>Activity log</summary>
                  <pre
                    onScroll={(e) => {
                      const x = e.currentTarget
                      x.dataset.read = x.scrollHeight - x.clientHeight - x.scrollTop > 25 ? '1' : ''
                    }}
                    ref={(el) => {
                      if (el && job.status === 'Running' && !el.dataset.read) el.scrollTop = el.scrollHeight
                    }}
                  >
                    {job.logs.join('\n')}
                  </pre>
                </details>
              )}
              <div className="actions">
                {['Queued', 'Running', 'Waiting', 'Paused'].includes(job.status) && (
                  <button className="outline" onClick={() => change('cancel', { id: job.id })}>
                    <Square />
                    Cancel task
                  </button>
                )}
                {!job.released && ['Failed', 'Cancelled', 'Paused', 'Waiting'].includes(job.status) && (
                  <button className="primary" onClick={() => change('resume', { id: job.id })}>
                    Resume
                  </button>
                )}
                {job.initialized &&
                  !job.check &&
                  ['Complete', 'Failed', 'Cancelled', 'Paused'].includes(job.status) && (
                    <button
                      className="outline"
                      onClick={() => download(job.id).catch(() => report('Patch unavailable'))}
                    >
                      <Download />
                      Download patch
                    </button>
                  )}
                {job.initialized && ['Cancelled', 'Complete', 'Failed'].includes(job.status) && (
                  <button
                    onClick={() => {
                      if (
                        confirm(
                          'Permanently delete this workspace and any changes inside? Download the patch first. The task log stays.',
                        )
                      )
                        change('release', { id: job.id })
                    }}
                  >
                    Delete workspace
                  </button>
                )}
              </div>
            </>
          )}
          {err && <p role="alert">{err}</p>}
        </div>
      </dialog>
      {err && !modal && (
        <button className="error" onClick={() => report('')}>
          {err}
          <X />
        </button>
      )}
    </>
  )
}
navigator.serviceWorker?.register('/sw.js').catch(() => {})
createRoot(document.getElementById('root')!).render(<App />)
