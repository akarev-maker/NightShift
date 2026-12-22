import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Clock, Moon, Smartphone } from 'lucide-react'
import { blocked, breakdown, clock, describe, money, type Power } from './powerView.ts'
// A window onto the header's night scene. The moon sets as the sleep timer runs out.
function Porthole({ up, lit }: { up: number; lit: boolean }) {
  const moon = [
    [4, 0, 6],
    [2, 1, 10],
    [1, 2, 12],
    [0, 4, 14],
    [1, 10, 12],
    [2, 12, 10],
    [4, 13, 6],
  ]
  return (
    <svg className="porthole" viewBox="0 0 92 68" shapeRendering="crispEdges" aria-hidden>
      <defs>
        <linearGradient id="dusk" x2="0" y2="1">
          <stop stopColor="#203363" />
          <stop offset=".45" stopColor="#4559a0" />
          <stop offset=".75" stopColor="#978ad1" />
          <stop offset="1" stopColor="#f5a997" />
        </linearGradient>
      </defs>
      <rect width="92" height="68" fill="url(#dusk)" />
      <rect className="dark" width="92" height="68" fill="#101733" style={{ opacity: 0.88 * (1 - up) }} />
      <path
        fill="#fff"
        opacity=".8"
        d="M12 10h2v2h-2zM27 21h1v1h-1zM38 8h1v1h-1zM80 12h2v2h-2zM72 27h1v1h-1zM20 33h1v1h-1zM58 6h1v1h-1z"
      />
      <g
        className="moon"
        style={{ transform: `translateY(${Math.round((1 - up) * 44)}px)` }}
        fill="#fff4d2"
      >
        {moon.map(([x, y, w], i) => (
          <rect key={i} x={44 + x} y={9 + y} width={w} height={(moon[i + 1]?.[1] ?? 14) - y} />
        ))}
      </g>
      <path fill="#293869" d="M0 46h8v-3h9v-3h11v3h8v4h10v-3h9v-4h12v-3h10v4h8v3h7v24H0z" />
      <path fill="#13224a" d="M0 56h13v-3h15v3h13v3h16v-3h12v-3h13v3h10v12H0z" />
      <path fill="#13224a" d="M18 46h10v2h2v8H16v-8h2z" />
      <path fill={lit ? '#ffc797' : '#293869'} d="M21 50h4v4h-4z" />
    </svg>
  )
}
export function CloudBar({
  power: p,
  offline,
  busy,
  keep,
  stop,
  pair,
}: {
  power: Power
  offline: boolean
  busy: boolean
  keep: () => void
  stop: () => void
  pair: () => void
}) {
  // Count down on the server's clock, so a phone with the wrong time still shows the right one.
  const skew = useRef(0)
  const [, tick] = useState(0)
  useEffect(() => {
    skew.current = p.now - Date.now()
  }, [p.now])
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500)
    return () => clearInterval(t)
  }, [])
  const now = Date.now() + (skew.current || p.now - Date.now())
  const view = describe(p, now, offline),
    asleep = offline || p.stopping,
    warning = asleep ? '' : p.error || blocked(p)
  const b = p.budget,
    cost = b && breakdown(b, now)
  return (
    <section className="night" aria-label="Server">
      <div className="nightnow">
        <Porthole up={view.up} lit={!asleep && p.busy} />
        <div>
          <h2>{view.title}</h2>
          <p>{view.detail}</p>
          <p>
            Next wake-up: <b>{p.wake > now ? clock(p.wake, now) : 'none scheduled'}</b>
          </p>
        </div>
        <div className="nightbuttons">
          {asleep ? (
            <a href={p.launcher}>Open launcher</a>
          ) : (
            <>
              {!p.busy && (
                <>
                  <button className="stay" disabled={busy || cost?.out} onClick={keep}>
                    <Clock />
                    Stay on 1 hour
                  </button>
                  <button disabled={busy} onClick={stop}>
                    <Moon />
                    Shut down
                  </button>
                </>
              )}
              <button onClick={pair} title="Pair this browser so it can wake the server later">
                <Smartphone />
                Phone launcher
              </button>
            </>
          )}
        </div>
      </div>
      {warning && <p role="alert">{warning}</p>}
      {b && cost && (
        <details className={'cost' + (cost.low ? ' low' : '')}>
          <summary>
            <strong>{cost.headline}</strong>
            <span>
              {money(b.spent)} of {money(b.target)} spent
            </span>
            <ChevronDown />
            <span className="track">
              <i style={{ width: cost.used + '%' }} />
            </span>
          </summary>
          <div className="costs">
            {cost.out && (
              <p>
                New tasks are paused{b.remaining > 0 && ' until ' + clock(cost.reset, now)}. A task that’s
                already running can finish.
              </p>
            )}
            <dl>
              {cost.rows.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{money(value)}</dd>
                </div>
              ))}
              <div className="total">
                <dt>Monthly limit</dt>
                <dd>{money(b.target)}</dd>
              </div>
            </dl>
            <p>
              You have about {money(b.remaining)} of your Azure student credit left. These are estimates, so
              check the Azure portal for the real bill.
            </p>
            <p>
              Azure also turns the server off at 7 AM Eastern every day. A task that was running continues
              by itself a few minutes later. New tasks pause at the monthly limit, but a running task can go
              slightly over it.
            </p>
          </div>
        </details>
      )}
    </section>
  )
}
export function SleepDialog({
  power: p,
  busy,
  stop,
  cancel,
}: {
  power: Power
  busy: boolean
  stop: () => void
  cancel: () => void
}) {
  return (
    <>
      <p>
        Your files, history and settings are saved.{' '}
        {p.wake > p.now
          ? 'It will wake up for your next task, ' + clock(p.wake, p.now) + '.'
          : 'Start it again any time from the launcher.'}
      </p>
      <div className="actions">
        <button className="primary" disabled={busy || p.busy} onClick={stop}>
          <Moon />
          Shut down
        </button>
        <button className="outline" onClick={cancel}>
          Keep it on
        </button>
      </div>
      {p.busy && <p>A task is using the server. Cancel it first, or wait for it to finish.</p>}
    </>
  )
}
