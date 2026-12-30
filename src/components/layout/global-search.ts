import { searchSpots, searchWords } from '@/shared/chat/search-text'

export type SearchKind = 'thread' | 'chat' | 'file' | 'work' | 'agent' | 'automation' | 'skill' | 'mcp' | 'connector'

/** Something a search can open, once, with the passages in it that matched. */
export type SearchResult = {
  kind: SearchKind
  id: string
  title: string
  /** Beside the title: the agent a thread is with, say. */
  detail?: string
  /** Text about it that a search also looks in, shown when the title doesn't match. */
  description?: string
  scope?: 'personal' | 'workspace'
  /** When it last changed, or when the matching message was sent. */
  at?: number
  agentId?: string
  /** A channel or direct message, where a message has a link of its own. */
  room?: boolean
  note?: boolean
  logoUrl?: string
  passages?: Passage[]
}

export type Passage = { id?: string; author?: string; text: string; at?: number }

export const SEARCH_KINDS: Array<{ kind: SearchKind; label: string }> = [
  { kind: 'thread', label: 'Threads' },
  { kind: 'chat', label: 'Chats' },
  { kind: 'file', label: 'Files' },
  { kind: 'work', label: 'Tasks' },
  { kind: 'agent', label: 'Agents' },
  { kind: 'automation', label: 'Automations' },
  { kind: 'skill', label: 'Skills' },
  { kind: 'mcp', label: 'MCP servers' },
  { kind: 'connector', label: 'Apps' },
]

const keyOf = ({ kind, id }: Pick<SearchResult, 'kind' | 'id'>) => `${kind}:${id}`

/** The same item can be found by its title and by several passages; it is one result with all of them. */
export function mergeResults(lists: ReadonlyArray<readonly SearchResult[]>): SearchResult[] {
  const merged = new Map<string, SearchResult>()
  for (const result of lists.flat()) {
    const known = merged.get(keyOf(result))
    if (!known) {
      merged.set(keyOf(result), result)
      continue
    }
    const seen = new Set(known.passages?.map(({ id }) => id))
    merged.set(keyOf(result), {
      ...result, ...known,
      detail: known.detail ?? result.detail, agentId: known.agentId ?? result.agentId,
      at: Math.max(known.at ?? 0, result.at ?? 0) || undefined,
      passages: [...known.passages ?? [], ...(result.passages ?? []).filter(({ id }) => !id || !seen.has(id))],
    })
  }
  return [...merged.values()]
}

/** How well a title answers the search: the phrase itself, then every word, then only the text inside. */
function titleRank(title: string, phrase: string, words: readonly string[]): number {
  const lower = title.toLowerCase()
  if (lower.includes(phrase)) return 2
  return words.length && words.every(word => lower.includes(word)) ? 1 : 0
}

/** Best first: titles, then text, the newest of each first. */
export function rankResults(results: readonly SearchResult[], query: string): SearchResult[] {
  const phrase = query.trim().toLowerCase()
  const words = searchWords(phrase)
  return results.map(result => ({ result, rank: titleRank(result.title, phrase, words) }))
    .toSorted((a, b) => b.rank - a.rank || (b.result.at ?? 0) - (a.result.at ?? 0))
    .map(({ result }) => result)
}

/** Whether an item that is filtered here, not by the server, has every word somewhere. */
export function answers(result: SearchResult, query: string): boolean {
  const text = `${result.title}\n${result.description ?? ''}`.toLowerCase()
  const words = searchWords(query)
  return text.includes(query.trim().toLowerCase()) || (words.length > 0 && words.every(word => text.includes(word)))
}

/** The passage to show under a result: one with the phrase as typed if there is one. */
export function bestPassage(result: SearchResult, query: string): Passage | undefined {
  const phrase = query.trim().toLowerCase()
  const passages = result.passages ?? []
  const found = passages.find(({ text }) => text.toLowerCase().includes(phrase)) ?? passages[0]
  if (found) return found
  return result.description && searchSpots(result.description, query).length ? { text: result.description } : undefined
}

const BEFORE_MATCH = 40

/** One line of a passage, without markdown marks, starting a few words before the match. */
export function snippetText(text: string, query: string): string {
  const flat = text.replace(/\]\([^)]*\)/g, ']').replace(/[*_`#>|[\]]+/g, ' ').replace(/\s+/g, ' ').trim()
  const first = searchSpots(flat, query)[0]?.[0] ?? 0
  if (first < BEFORE_MATCH) return flat
  return `…${flat.slice(flat.lastIndexOf(' ', first - BEFORE_MATCH / 2) + 1)}`
}

const MINUTE = 60_000

/** How long ago, as short as the sidebar's: 5m, 3h, 2d, 4w, then the date. */
export function shortAge(at: number, now: number): string {
  const minutes = Math.floor((now - at) / MINUTE)
  if (minutes < 1) return 'Now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`
  if (minutes < 10_080) return `${Math.floor(minutes / 1440)}d`
  if (minutes < 40_320) return `${Math.floor(minutes / 10_080)}w`
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}
