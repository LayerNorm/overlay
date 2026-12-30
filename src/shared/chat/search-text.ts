/** The words of a search, as the text index splits them. */
export const searchWords = (value: string): string[] => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Where a search is in a text, as [start, end) pairs: the phrase as typed, or each of its words when the text has them
 * apart. A word matches from its start, so `deploy` finds `deployed`.
 */
export function searchSpots(text: string, query: string): Array<[number, number]> {
  const spots = (pattern: string) => Array.from(text.matchAll(new RegExp(pattern, 'giu')), match => [match.index, match.index + match[0].length] as [number, number])
  const phrase = query.trim()
  if (!phrase) return []
  const whole = spots(phrase.split(/\s+/).map(escaped).join('\\s+'))
  if (whole.length) return whole
  const words = searchWords(phrase)
  return words.length ? spots(`(?<![\\p{L}\\p{N}])(?:${words.sort((a, b) => b.length - a.length).map(escaped).join('|')})`) : []
}

/** One line of a passage, without markdown marks, starting a few words before the match. `before` is how far into the line a match may be. */
export function snippetText(text: string, query: string, before = 40): string {
  const flat = text.replace(/\]\([^)]*\)/g, ']').replace(/[*_`#>|[\]]+/g, ' ').replace(/\s+/g, ' ').trim()
  const first = searchSpots(flat, query)[0]?.[0] ?? 0
  if (first < before) return flat
  return `…${flat.slice(flat.lastIndexOf(' ', first - before / 2) + 1)}`
}
