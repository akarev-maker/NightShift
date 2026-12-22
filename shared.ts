export const agents = ['claude', 'codex', 'agy'] as const
export type Agent = (typeof agents)[number]
export const names = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' }
export const models = {
  claude: ['opus', 'sonnet', 'fable', 'haiku'],
  codex: ['gpt-6.3-astra', 'default'],
  agy: ['gemini-helium-high', 'gemini-4-hydrogen-high'],
}
export type Efforts = Partial<Record<Agent, string>>
// The owner wants these three. Lower ones give up quality and higher ones rarely add any.
export const levels = ['medium', 'high', 'xhigh']
export function choices(a: Agent, model: string, h: Health): string[] {
  if (a === 'codex') return levels.filter((l) => h.efforts?.[model]?.includes(l) ?? true)
  return /haiku-[34]/.test(model) ? [] : levels
}
export function suited(a: Agent, model: string, effort: string, h: Health) {
  const known = choices(a, model, h)
  return known.includes(effort) ? effort : (known.at(-1) ?? '')
}
export type Options = { effort?: Efforts; models: Record<Agent, string>; team: Agent[]; qa: boolean }
export const defaults: Options = {
  models: { claude: 'opus', codex: 'gpt-6.3-astra', agy: 'gemini-helium-high' },
  effort: { claude: 'high', codex: 'high', agy: 'high' },
  team: [...agents],
  qa: false,
}
export type Job = Options & {
  id: string
  prompt: string
  ref: string
  created: number
  due: number
  status: 'Queued' | 'Running' | 'Waiting' | 'Paused' | 'Cancelled' | 'Complete' | 'Failed'
  lead?: Agent
  logs: string[]
  check?: boolean
  initialized?: boolean
  released?: boolean
  shots?: string[]
  phase?: string
  implemented?: boolean
  summary?: string
  commit?: string
  title?: string
  // Progress through the build, review and fix steps, so a pause never repeats finished ones.
  built?: boolean
  reviewed?: boolean
  findings?: string
  repaired?: boolean
  interrupted?: boolean
  // Pieces queued together by one "continue 5".
  series?: string
}
export type Health = {
  efforts?: Record<string, string[]>
  catalog?: string[]
  checkedAt?: number
  windows?: Partial<Record<Agent, { label: string; left: number; reset: number }[]>>
  codex?: number
  worker: boolean
  project: string
  branch: string
  ref: string
  available: Agent[]
  limits: Partial<Record<Agent, number>>
  remaining?: number
  paused: boolean
}
// The agents that can work now, in the order they are asked. One that is almost out goes last, because
// stopping halfway makes the next agent pay to understand the work again.
export function route(opts: Options, h: Health, now = Date.now()) {
  const low = (a: Agent) =>
    !!h.windows?.[a]?.some((w) => w.left < (w.label === 'Weekly' ? 3 : 10) && !(w.reset <= now))
  const ready = agents.filter(
    (a) => opts.team.includes(a) && h.available.includes(a) && (h.limits[a] ?? 0) <= now,
  )
  return [...ready.filter((a) => !low(a)), ...ready.filter(low)]
}

// "continue" is one piece of work. "continue 5" is five, each in its own fresh chat.
export function pieces(prompt: string) {
  const m = /^(?:continue|keep going)(?:\s*[x×]?\s*(\d{1,2}))?(?:\s*times)?[\s.!]*$/i.exec(prompt.trim())
  return m ? Math.min(10, Math.max(1, Number(m[1] ?? 1))) : 0
}
