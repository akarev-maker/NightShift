// Run only the built-in usage command in an empty directory. Never send a coding prompt.
// Prints what was drawn up to the moment before the screen is closed.
export const usageCommand = String.raw`mkdir -p /tmp/astra-usage && cd /tmp/astra-usage || exit 1
export TERM=xterm-256color TZ=UTC
(sleep 2; printf "/usage\r"; sleep 4; cp /tmp/usage.raw /tmp/usage.open; printf "\033"; sleep 0.3; printf "\003\003") | timeout -k 1 9 script -qfec "stty cols 140 rows 64; claude" /tmp/usage.raw >/dev/null
cat /tmp/usage.open`

// The rows a terminal would show. Claude redraws only the characters that changed, so the order
// in which text was sent says nothing about what is on screen.
function screen(raw: string, cols = 140, rows = 64) {
  const blank = () => Array.from({ length: rows }, () => Array<string>(cols).fill(' '))
  let grid = blank(),
    x = 0,
    y = 0,
    saved = [0, 0]
  const codes =
    /\x1b\[([\d;:?<=>]*)[ -/]*([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[ -/]*([0-~])|([^\x1b])/gu
  for (const [, args, code, escape, char] of raw.matchAll(codes)) {
    if (char === '\r') x = 0
    else if (char === '\b') x = Math.max(0, x - 1)
    else if (char === '\n') {
      if (++y === rows) {
        grid = [...grid.slice(1), ...blank().slice(0, 1)]
        y--
      }
    } else if (char && char >= ' ') {
      if (x < cols) grid[y][x++] = char
    } else if (escape === '7') saved = [x, y]
    else if (escape === '8') [x, y] = saved
    else if (code && /^\?(1049|47)$/.test(args)) grid = blank()
    else if (code && !/^[?<=>]/.test(args)) {
      const [a = 0, b = 0] = args.split(';').map(Number)
      const n = a || 1
      if (code === 'H' || code === 'f') [x, y] = [(b || 1) - 1, n - 1]
      else if (code === 'G') x = n - 1
      else if (code === 'd') y = n - 1
      else if (code === 'A') y -= n
      else if (code === 'B') y += n
      else if (code === 'C') x += n
      else if (code === 'D') x -= n
      else if (code === 'K') grid[y].fill(' ', a ? 0 : x, a === 1 ? x + 1 : cols)
      else if (code === 'X') grid[y].fill(' ', x, x + n)
      else if (code === 'J') {
        grid[y].fill(' ', a ? 0 : x, a === 1 ? x + 1 : cols)
        grid.forEach((row, i) => (a > 1 || (a ? i < y : i > y)) && row.fill(' '))
      }
      x = Math.min(cols - 1, Math.max(0, x))
      y = Math.min(rows - 1, Math.max(0, y))
    }
  }
  return grid.map((row) => row.join('').trimEnd()).join('\n')
}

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
  // Each window is a heading, a bar with its percentage, and a reset time.
  const sections = screen(raw).split(/^\s*(?=Current (?:session|week))/m)
  const read = (label: string, heading: RegExp) => {
    const text =
      sections
        .find((s) => heading.test(s))
        ?.split('\n')
        .slice(0, 3)
        .join('\n') ?? ''
    const used = Number(text.match(/(?<!\d)(\d{1,3})% used/)?.[1] ?? NaN)
    return used <= 100 ? [{ label, left: 100 - used, reset: resetTime(text.replace(/\s/g, ''), now) }] : []
  }
  const windows = [
    ...read('5 hours', /^Current session/),
    ...read('Weekly', /^Current week \(all models\)/),
  ]
  // Half a screen is still loading. Unknown is better than a guess.
  return windows.length === 2 ? windows : []
}
