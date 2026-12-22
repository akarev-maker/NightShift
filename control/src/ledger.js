// The server's paid public address was removed. It reaches out through Azure's shared ones instead.
const released = Date.parse('2026-12-23T00:00:00Z')
const first = Date.parse('2026-12-22T00:50:06Z'),
  hour = 3600000
export function initial() {
  return {
    runs: [[first, Date.parse('2026-12-22T00:51:51Z')], [Date.parse('2026-12-22T01:20:38Z')]],
    queue: [],
    seen: [],
    diskChange: 0,
  }
}
export function meter(s, t) {
  const d = new Date(t),
    month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth()),
    next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1)
  const usage = (start, end) =>
    s.runs.reduce((n, [a, b]) => n + Math.max(0, Math.min(end, b || t) - Math.max(a, start)) / hour, 0)
  function base(from, to) {
    let cost = 0
    for (let a = Math.max(first, from); a < to;) {
      const date = new Date(a),
        m = Date.UTC(date.getUTCFullYear(), date.getUTCMonth()),
        n = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1)
      const b = Math.min(to, n),
        ssd = Math.max(0, Math.min(b, s.diskChange || b) - a)
      cost +=
        (Math.max(0, Math.min(b, released) - a) / hour) * 0.005 +
        ((b - a) * (1.536 + 0.35) + ssd * (2.4 - 1.536)) / (n - m)
      a = b
    }
    return cost
  }
  const hours = usage(month, t),
    spent = base(month, t) + hours * 0.0752,
    reserved = base(month, next),
    target = 7.5
  return {
    hours,
    spent,
    target,
    reserved,
    remaining: Math.max(0, 100 - base(first, t) - usage(first, t) * 0.0752),
    left: Math.max(0, (target - reserved) / 0.0752 - hours),
  }
}
export function record(s, status, now) {
  const last = s.runs.at(-1)
  if (status === 'deallocated' && !last[1]) last[1] = s.stopRequested || now
  if (['starting', 'running'].includes(status) && last[1]) s.runs.push([now])
  if (status === 'deallocated') s.stopRequested = 0
}
// Running, but nothing has reported in for half an hour, so nothing would ever turn it off.
export function silent(s, now) {
  return now - Math.max(s.last || 0, s.runs.at(-1)[0]) > 30 * 60000
}
// Azure's daily shutdown at 7 AM Eastern interrupted a task. A stop at any other time was somebody's choice.
export function cutOff(s) {
  const time = new Date(s.last || 0).toLocaleTimeString('en-GB', { timeZone: 'America/New_York' })
  return !!s.busy && /^(06:59|07:[0-2]\d)/.test(time)
}
