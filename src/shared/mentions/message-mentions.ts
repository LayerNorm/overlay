import { mentionLink } from '@overlay/chat-core/assignment-text'

const MOST_NAMES = 8
const LONGEST_NAME = 120
const isWordCharacter = (character: string | undefined) => character !== undefined && /[\p{L}\p{N}_-]/u.test(character)

/** Whether `text` starts with `name` and the name ends there, so "Gmail" is not found in "Gmailer". */
const startsWithName = (text: string, name: string) =>
  text.slice(0, name.length).toLowerCase() === name.toLowerCase() && !isWordCharacter(text[name.length])

/** What follows each @ in a message that names none of `known`, up to the end of its line. Email addresses and code are left out. */
export function mentionCandidates(text: string, known: ReadonlyArray<{ name: string }>): string[] {
  const found = new Set<string>()
  const prose = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, ' ')
  for (const match of prose.matchAll(/(^|[^\p{L}\p{N}_@/.])@(?=[\p{L}\p{N}])/gu)) {
    const after = prose.slice(match.index + match[0].length).split('\n', 1)[0]!.slice(0, LONGEST_NAME).trim()
    if (!after || known.some(({ name }) => name.trim() && startsWithName(after, name.trim()))) continue
    found.add(after)
    if (found.size >= MOST_NAMES) break
  }
  return [...found]
}

/** The longest-named item the text starts with. */
export function namedAt<Item extends { name: string }>(text: string, items: readonly Item[]): Item | undefined {
  return items.filter(({ name }) => name.trim() && startsWithName(text, name))
    .sort((a, b) => b.name.length - a.name.length)[0]
}

/** An Overlay id as written in prose: alone, in backticks or in parentheses, not inside a link or an address. */
const ID = /(?<![\w/=#%-])`?([a-z0-9]{32})`?(?![\w/%-])/g

export const namedIds = (text: string): string[] => [...new Set([...text.matchAll(ID)].map((match) => match[1]!))]

/** Writes the name in place of each known id, as a link its chip is drawn from. */
export function withNamedIds(text: string, items: ReadonlyArray<{ id: string; name: string }>): string {
  const byId = new Map(items.map((item) => [item.id, item]))
  return text.replace(ID, (written, id: string) => {
    const item = byId.get(id)
    return item ? mentionLink(item.name, item.id) : written
  })
}
