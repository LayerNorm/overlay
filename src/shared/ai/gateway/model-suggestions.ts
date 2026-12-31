import { parseByokModelId } from './byok-model-conversion'
import type { ChatModel, ModelReasoningLevel } from './model-types'

/** What an agent mostly does, which decides the models suggested for it. */
export type WorkKind = 'code' | 'writing' | 'research' | 'numbers' | 'general'

/** Model lines, matched against a model's id and name. The first match wins, so narrower lines come first. */
const FAMILIES = {
  opus: /opus/, sonnet: /sonnet/, haiku: /haiku/,
  astra: /gpt.*\bastra\b/, sol: /gpt.*\bsol\b/, terra: /gpt.*\bterra\b/, luna: /gpt.*\bluna\b/,
  'gemini-flash': /gemini.*flash/, gemini: /gemini/,
  grok: /grok/, kimi: /kimi/,
  'deepseek-flash': /deepseek.*flash/, deepseek: /deepseek/,
  'qwen-flash': /qwen.*flash/, qwen: /qwen/,
  'minimax-flash': /minimax.*flash/, minimax: /minimax/,
  'glm-flash': /glm.*flash/, glm: /glm/,
} as const
type Family = keyof typeof FAMILIES

/** Best first. `ai` is the plan recommended for that work, and `noun` finishes "Good for …". */
export const WORK_KINDS: Record<WorkKind, { label: string; noun: string; ai: 'anthropic' | 'openai'; best: readonly Family[] }> = {
  code: { label: 'Code', noun: 'coding', ai: 'anthropic', best: ['opus', 'sol', 'kimi', 'grok'] },
  writing: { label: 'Write', noun: 'writing', ai: 'anthropic', best: ['sonnet', 'sol', 'gemini', 'kimi'] },
  research: { label: 'Research', noun: 'research', ai: 'openai', best: ['gemini', 'sol', 'grok', 'sonnet'] },
  numbers: { label: 'Numbers', noun: 'working with numbers', ai: 'openai', best: ['astra', 'opus', 'deepseek', 'gemini'] },
  general: { label: 'A bit of everything', noun: 'everyday work', ai: 'openai', best: ['sol', 'sonnet', 'gemini', 'kimi'] },
}
/** Overlay's short list: one line from each maker. */
const ONE_PER_MAKER: readonly Family[] = ['opus', 'sol', 'gemini', 'grok', 'kimi', 'deepseek-flash', 'qwen', 'minimax', 'glm']
const SMARTEST: ReadonlySet<Family> = new Set(['opus', 'astra'])
const FASTEST: ReadonlySet<Family> = new Set(['haiku', 'luna', 'gemini-flash', 'deepseek-flash', 'qwen-flash', 'minimax-flash', 'glm-flash'])
/** How many models a group shows before "All models". */
const SHORT = 6

const KIND_WORDS: ReadonlyArray<readonly [WorkKind, RegExp]> = [
  ['code', /\b(code|coding|software|engineer\w*|developer|bugs?|pull requests?|repos?|repository|deploy\w*)\b/i],
  ['numbers', /\b(financ\w*|account(s|ing)|budgets?|invoices?|spending|expenses?|spreadsheets?|numbers|figures|forecast\w*)\b/i],
  ['writing', /\b(writ(e|es|ing|er)|draft\w*|blog|posts?|copy|content|emails?|newsletter|edit(s|or)|repl(y|ies))\b/i],
  ['research', /\b(research\w*|sources?|evidence|find(s|ing)?|competitors?|market|leads?|analy[sz]e\w*)\b/i],
]
/** What an agent mostly does, read from its name and instructions. */
export function workKindOf(text: string): WorkKind {
  return KIND_WORDS.find(([, words]) => words.test(text))?.[0] ?? 'general'
}

type Rated = Pick<ChatModel, 'id' | 'name' | 'connectionName' | 'subscription'> & { provider?: string }

function familyOf(model: Rated): Family | null {
  const text = `${model.id.split('/').at(-1)} ${model.name}`.toLowerCase()
  return (Object.keys(FAMILIES) as Family[]).find((family) => FAMILIES[family].test(text)) ?? null
}
/** The version in a model's name: "Claude Opus 5.5" and "Claude Opus 4 6" both read as numbers, and "Grok 4.20" is older than 4.7. */
function versionOf(name: string): number {
  const [, major, minor] = /(\d{1,2})(?!\d)(?:[. ](\d{1,2})(?![\dBb]))?/.exec(name) ?? []
  return major ? Number(`${major}.${minor ?? 0}`) : 0
}
/** The newest model of each line, in the order given. */
function newestByFamily<T extends Rated>(models: readonly T[]): Map<Family, T> {
  const newest = new Map<Family, T>()
  for (const model of models) {
    const family = familyOf(model)
    if (!family || model.subscription?.unavailable) continue
    const known = newest.get(family)
    if (!known || versionOf(model.name) > versionOf(known.name)) newest.set(family, model)
  }
  return newest
}

export type ModelGroup<T> = {
  id: string
  name: string
  /** A connected plan or key, or the models Overlay hosts. */
  source: 'plan' | 'key' | 'overlay'
  suggested: T | null
  /** What to show first, the suggested one leading. */
  short: T[]
  models: T[]
}

function group<T extends Rated>(base: Pick<ModelGroup<T>, 'id' | 'name' | 'source'>, models: T[], kind: WorkKind, lines?: readonly Family[]): ModelGroup<T> {
  const newest = newestByFamily(models)
  const picked = WORK_KINDS[kind].best.map((family) => newest.get(family)).find(Boolean) ?? newest.values().next().value ?? models.find((model) => !model.subscription?.unavailable) ?? null
  const rest = lines ? lines.flatMap((family) => newest.get(family) ?? []) : newest.size ? [...newest.values()] : models
  // One model from each maker, so what is suggested replaces its own maker's line.
  const others = rest.filter((model) => model !== picked && !(lines && picked && model.provider === picked.provider))
  return { ...base, models, suggested: picked, short: [...(picked ? [picked] : []), ...others].slice(0, SHORT) }
}

/**
 * What an agent can run on: each connected plan or key first, then Overlay's own models from several makers. Overlay's
 * list leaves out makers already connected, since theirs are included; the full list still has them.
 */
export function modelGroups<T extends Rated>(models: readonly T[], kind: WorkKind): ModelGroup<T>[] {
  const connected = new Map<string, T[]>()
  const hosted: T[] = []
  for (const model of models) {
    const connection = parseByokModelId(model.id)?.connectionId ?? model.subscription?.connectionId
    if (!connection) hosted.push(model)
    else connected.set(connection, [...(connected.get(connection) ?? []), model])
  }
  const groups = [...connected].map(([id, list]) => group({ id, name: list[0]!.connectionName ?? 'Connected', source: list[0]!.subscription ? 'plan' : 'key' }, list, kind))
  const makers = new Set([...connected.values()].flat().filter((model) => model.subscription).map((model) => model.provider))
  const offered = hosted.filter((model) => !makers.has(model.provider))
  return offered.length ? [...groups, group({ id: 'overlay', name: 'Overlay models', source: 'overlay' }, offered, kind, ONE_PER_MAKER)] : groups
}

/** The model to start with: from the first connected AI, or Overlay's. */
export function suggestedModel<T extends Rated>(models: readonly T[], kind: WorkKind): T | null {
  return modelGroups(models, kind).find((entry) => entry.suggested)?.suggested ?? null
}

/** One short word beside a model, only where it helps to choose. */
export function modelWord<T extends Rated>(model: T, within: Pick<ModelGroup<T>, 'suggested' | 'models'>): string {
  if (model === within.suggested) return 'Suggested'
  const family = familyOf(model)
  if (!family || newestByFamily(within.models).get(family) !== model) return ''
  return SMARTEST.has(family) ? 'Smartest' : FASTEST.has(family) ? 'Fastest' : ''
}

/** What each effort level means, in a few words. */
export const EFFORT_HINTS: Record<ModelReasoningLevel, string> = {
  'provider-default': 'The model decides',
  none: 'Answers right away',
  minimal: 'For very simple jobs',
  low: 'Quick replies',
  medium: 'Right for most work',
  high: 'Thinks longer, uses more',
  xhigh: 'For the hardest problems',
}
