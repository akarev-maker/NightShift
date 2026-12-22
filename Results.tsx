import { useEffect, useState } from 'react'
import type { Job } from './shared.ts'
export function Results({ job, auth }: { job: Job; auth: Record<string, string> }) {
  const [picked, pick] = useState('')
  const shot = picked || job.shots?.[0] || ''
  const [src, load] = useState('')
  const [patch, view] = useState<string>()
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!job.shots?.includes(shot)) return
    const abort = new AbortController()
    let url = ''
    load('')
    fetch('/job/' + job.id + '/' + shot, { headers: auth, signal: abort.signal })
      .then(async (r) => {
        if (!r.ok) throw Error()
        const blob = await r.blob()
        if (!abort.signal.aborted) {
          url = URL.createObjectURL(blob)
          load(url)
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) load('error')
      })
    return () => {
      abort.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [job.id, shot, job.shots?.join()])
  async function changes() {
    if (patch !== undefined) {
      view(undefined)
      return
    }
    setLoading(true)
    try {
      const r = await fetch('/job/' + job.id + '/patch', { headers: auth })
      if (!r.ok) throw Error()
      const text = await r.text()
      view(
        text.length > 100000
          ? text.slice(0, 100000) + '\n… Download the patch to see all changes.'
          : text || 'No file changes.',
      )
    } catch {
      view('Changes unavailable. Check the Docker worker.')
    } finally {
      setLoading(false)
    }
  }
  return (
    <>
      {job.phase && <small>{job.phase}</small>}
      {job.status === 'Waiting' && (
        <p>Waiting for quota. Next check after {new Date(job.due).toLocaleString()}.</p>
      )}
      {job.summary && (
        <details open>
          <summary>Agent report</summary>
          <p>{job.summary}</p>
        </details>
      )}
      {!!job.shots?.length && (
        <>
          <div className="shotbar">
            {job.shots.map((n) => (
              <button key={n} aria-pressed={n === shot} onClick={() => pick(n)}>
                {{ result: 'Result', chromium: 'Chromium', webkit: 'WebKit' }[n]}
              </button>
            ))}
          </div>
          {src === 'error' ? (
            <p>Could not load capture.</p>
          ) : src ? (
            <a className="shot" href={src} target="_blank" rel="noopener noreferrer">
              <img width="1440" height="900" src={src} alt={shot + ' project screenshot'} />
            </a>
          ) : (
            <p>Loading capture…</p>
          )}
        </>
      )}
      {job.initialized &&
        !job.check &&
        ['Complete', 'Paused', 'Failed', 'Cancelled'].includes(job.status) && (
          <>
            <button className="outline" onClick={changes} disabled={loading}>
              {loading ? 'Reading files…' : patch === undefined ? 'Review changes' : 'Hide changes'}
            </button>
            {patch !== undefined && (
              <pre className="diff">
                {patch.split('\n').map((l, i) => (
                  <span key={i} className={l.startsWith('+') ? 'plus' : l.startsWith('-') ? 'minus' : ''}>
                    {l + '\n'}
                  </span>
                ))}
              </pre>
            )}
          </>
        )}
    </>
  )
}
