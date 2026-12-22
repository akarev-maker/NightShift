import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Box, ChevronDown, Moon } from 'lucide-react'
import { Porthole } from './CloudBar.tsx'
import { draw } from './scenery.ts'
import { breakdown, money, remoteView, type Recent, type Remote } from './powerView.ts'
// Talks to the small always-on service that can start the server. The app receives its key from the server.
export async function ask(action: string, data: object = {}) {
  const { url, key } = JSON.parse(localStorage.remote)
  const r = await fetch(url + '/power', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, action }),
    signal: AbortSignal.timeout(25000),
  })
  const result = r.ok ? await r.json() : { error: 'Couldn’t reach Azure. Try again in a moment.' }
  if (result.error) throw Error(result.error)
  return result
}
export function Brand() {
  return (
    <div className="brand">
      <svg width="33" height="33" viewBox="0 0 64 64">
        <path
          fill="white"
          d="M30 2Q32 28 60 32Q32 35 30 62Q28 35 2 32Q28 28 30 2M51 4Q51 13 60 14Q51 15 51 24Q50 15 42 14Q50 13 51 4"
        />
      </svg>
      Nightshift
    </div>
  )
}
function Result({ task: { id, title, status, url, shot } }: { task: Recent }) {
  const [src, load] = useState<string>()
  const [open, toggle] = useState(false)
  useEffect(() => {
    if (!open || !shot || src) return
    ask('shot', { id })
      .then((r) => load(r.data ? 'data:image/png;base64,' + r.data : ''))
      .catch(() => load(''))
  }, [open])
  return (
    <div className="result">
      <button className="task" aria-expanded={open} onClick={() => toggle(!open)}>
        <Box />
        <div>
          <strong>{title}</strong>
        </div>
        <span className={'pill ' + status}>{status === 'Complete' ? 'Done' : status}</span>
        <ChevronDown />
      </button>
      {open && (
        <div className="opened">
          {shot &&
            (src ? (
              <img src={src} alt={'Result of ' + title} />
            ) : (
              <p>{src === '' ? 'The picture isn’t available.' : 'Loading the picture…'}</p>
            ))}
          {url ? (
            <a href={url} target="_blank" rel="noopener noreferrer">
              See the changes on GitHub
            </a>
          ) : (
            <p>Start the server to read the full report.</p>
          )}
        </div>
      )}
    </div>
  )
}
// The app while its server is off. Everything here is free to look at.
export function Asleep({
  cloud,
  see,
  prompt,
  write,
}: {
  cloud: Remote
  see: (cloud: Remote) => void
  prompt: string
  write: (prompt: string) => void
}) {
  const [busy, lock] = useState(false),
    [error, report] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null),
    // Kept when a request fails, so trying again never queues the same task twice.
    request = useRef('')
  useEffect(() => {
    const paint = () => draw(canvas.current!)
    paint()
    addEventListener('resize', paint)
    return () => removeEventListener('resize', paint)
  }, [])
  const now = Date.now(),
    view = remoteView(cloud, now),
    cost = breakdown(cloud.budget, now)
  async function act(action: string) {
    lock(true)
    report('')
    try {
      if (action === 'submit') request.current ||= crypto.randomUUID()
      see(await ask(action, action === 'submit' ? { id: request.current, prompt: prompt.trim() } : {}))
      if (action === 'submit') {
        request.current = ''
        write('')
      }
    } catch (e) {
      report((e as Error).message)
    } finally {
      lock(false)
    }
  }
  const send = () => prompt.trim() && !busy && !cost.out && act('submit')
  return (
    <>
      <header>
        <canvas ref={canvas} aria-hidden />
        <div className="wrap">
          <nav>
            <Brand />
          </nav>
          <h1>What should we build?</h1>
          <section className="compose">
            <textarea
              value={prompt}
              maxLength={16000}
              aria-label="Task prompt"
              placeholder="Describe a task, or type “continue” to work from the project’s notes…"
              onChange={(e) => {
                request.current = ''
                write(e.target.value)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send()
              }}
            />
            <div className="tools">
              <button className="primary wake" disabled={!prompt.trim() || busy || cost.out} onClick={send}>
                {view.off ? 'Wake up and run' : 'Run task'}
                <ArrowUp />
              </button>
            </div>
          </section>
        </div>
      </header>
      <main className="wrap">
        <section className="night" aria-label="Server">
          <div className="nightnow">
            <Porthole up={view.off ? 0 : 0.6} lit={false} />
            <div>
              <h2>{view.title}</h2>
              <p>{view.detail}</p>
              {!!cloud.queued && (
                <p>
                  {cloud.queued === 1 ? '1 task is' : cloud.queued + ' tasks are'} ready to start when it’s
                  up.
                </p>
              )}
              <p>
                {cost.headline} · {money(cloud.budget.spent)} of {money(cloud.budget.target)} spent
              </p>
            </div>
            {view.off && (
              <div className="nightbuttons">
                <button disabled={busy || cost.out} onClick={() => act('wake')}>
                  <Moon />
                  Just wake it up
                </button>
              </div>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
        </section>
        {!!cloud.recent?.length && (
          <>
            <div className="heading">
              <h2>Latest results</h2>
            </div>
            <section className="queue">
              {cloud.recent.map((task) => (
                <Result key={task.id} task={task} />
              ))}
            </section>
          </>
        )}
      </main>
    </>
  )
}
