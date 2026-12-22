export const agents = ['claude', 'codex', 'agy'] as const
export type Agent = (typeof agents)[number]
export const names = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' }
export const models = {
  claude: ['sonnet', 'opus', 'haiku'],
  codex: ['default'],
  agy: [
    'gemini-helium-high',
    'gemini-helium-medium',
    'gemini-helium-low',
    'gemini-helium-xhigh',
    'gemini-4-hydrogen-high',
    'gemini-4-hydrogen-medium',
  ],
}
export type Efforts = Partial<Record<Agent, string>>
export const levels = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
export function choices(a: Agent, model: string, h: Health): string[] {
  if (a === 'codex') return h.efforts?.[model] || levels.slice(0, 4)
  if (a === 'agy')
    return /^gemini-(helium|4-hydrogen)-/.test(model) ? levels.slice(0, 4) : ['none', ...levels.slice(0, 5)]
  if (model.includes('haiku')) return []
  return levels.slice(0, model.includes('sonnet') ? 3 : 5)
}
export type Options = { effort?: Efforts; models: Record<Agent, string>; team: Agent[]; qa: boolean }
export const defaults: Options = {
  models: { claude: 'sonnet', codex: 'default', agy: 'gemini-helium-high' },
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
export function route(opts: Options, h: Health, now = Date.now()) {
  return agents.filter((a) => opts.team.includes(a) && h.available.includes(a) && (h.limits[a] ?? 0) <= now)
}

// "continue" is one piece of work. "continue 5" is five, each in its own fresh chat.
export function pieces(prompt: string) {
  const m = /^(?:continue|keep going)(?:\s*[x×]?\s*(\d{1,2}))?(?:\s*times)?[\s.!]*$/i.exec(prompt.trim())
  return m ? Math.min(10, Math.max(1, Number(m[1] ?? 1))) : 0
}
