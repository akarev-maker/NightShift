import { stripVTControlCharacters } from 'node:util'

// Run only the built-in usage command in an empty directory. Never send a coding prompt.
export const usageCommand = String.raw`mkdir -p /tmp/astra-usage && cd /tmp/astra-usage || exit 1
export TERM=xterm-256color TZ=UTC
(sleep 2; printf "/usage\r"; sleep 4; printf "\033"; sleep 0.3; printf "\003\003") | timeout -k 1 9 script -qec "stty cols 140 rows 64; claude" /dev/null`

function resetTime(text: string, now: number) {
  const match = text.match(/(?:([A-Z][a-z]{2})(\d{1,2}),)?(\d{1,2})(?::(\d\d))?(am|pm)\(UTC\)/i)
  if (!match) return 0
  const [, month, day, hour, min, half] = match
  const t = new Date(now)
  if (month) {
    const i = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(month.toLowerCase())
    if (i < 0 || i % 3) return 0
    t.setUTCMonth(i / 3, Number(day))
  }
  t.setUTCHours((Number(hour) % 12) + (half.toLowerCase() === 'pm' ? 12 : 0), Number(min || 0), 0, 0)
  if (t.getTime() <= now) {
    if (month) t.setUTCFullYear(t.getUTCFullYear() + 1)
    else t.setUTCDate(t.getUTCDate() + 1)
  }
  return t.getTime() - now > (month ? 8 : 1) * 86400000 ? 0 : t.getTime()
}
export function parseClaudeUsage(raw: string, now = Date.now()) {
  const s = stripVTControlCharacters(raw).replace(/\s/g, '')
  const rows = [...s.matchAll(/(?<!\d)(\d{1,3})%used/gi)]
  let result: { label: string; left: number; reset: number }[] = []
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1],
      cur = rows[i]
    const between = s.slice(prev.index, cur.index)
    if (!/currentweek\(allmodels\)/i.test(between) || Number(prev[1]) > 100 || Number(cur[1]) > 100)
      continue
    const session = resetTime(between, now)
    const weekly = resetTime(
      s.slice(cur.index, Math.min(rows[i + 1]?.index ?? Infinity, cur.index + 120)),
      now,
    )
    result = [
      { label: '5 hours', left: 100 - Number(prev[1]), reset: session || result[0]?.reset || 0 },
      { label: 'Weekly', left: 100 - Number(cur[1]), reset: weekly || result[1]?.reset || 0 },
    ]
  }
  return result
}
