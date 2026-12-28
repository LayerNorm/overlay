import type { AssistantVisualBlock } from './types'

/** How long a sign-in link an agent hands out keeps working. */
export const CONNECT_LINK_TTL_MS = 10 * 60_000

const CONNECT_LINK = /(\*\*|__)?\[\s*(?:\*\*|__)?\s*(connect\s+[^\]\n]+?)\s*(?:\*\*|__)?\s*\]\(https?:\/\/[^\s)]+\)(?:\*\*|__)?/gi

/** The app a `[Connect <app>](url)` link is for, or null when the words only happen to start that way ("Connect with us"). */
export function connectServiceName(linkText: string): string | null {
  const name = linkText.trim().match(/^connect\s+(.+)$/i)?.[1]?.trim()
  return name && !/^(to|with|your|a|an|the|this|it|now)\b/i.test(name) ? name : null
}

/** One key for the ways an app is written: "Google Sheets", "googlesheets" and "Google_Sheets". */
export function connectKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function mapProse(text: string, change: (line: string) => string): string {
  let fenced = false
  return text.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    // A table row has no room for a card below it.
    return fenced || /^\s*\|/.test(line) ? line : change(line)
  }).join('\n')
}

/** A line keeps its words, and the cards it held stand on their own lines under it. */
function placeCards(line: string, keep: (key: string) => boolean): string {
  const cards: string[] = []
  let found = false
  const rest = line.replace(CONNECT_LINK, (link, _mark, label: string, offset: number) => {
    const name = connectServiceName(label)
    if (!name) return link
    found = true
    if (keep(connectKey(name))) cards.push(`[Connect ${name}](${link.match(/\((https?:[^\s)]+)\)/)![1]})`)
    // Mid-sentence the words still have to read; at the end of one, or alone, the card says it.
    const before = line.slice(0, offset).trim()
    const after = line.slice(offset + link.length).trim()
    const alone = !after && (!before || /([.!?:]|^\s*([-*+]|\d+[.)]))$/.test(before))
    return alone ? '' : `**Connect ${name}**`
  })
  if (!found) return line
  const indent = line.match(/^\s*(?:(?:[-*+]|\d+[.)])\s+)?/)![0].replace(/\S/g, ' ')
  if (!/[a-z0-9]/i.test(rest.replace(/^\s*\d+[.)]/, ''))) {
    return cards.map((card) => `${indent}${card}`).join('\n\n')
  }
  return [rest.trimEnd(), ...cards.map((card) => `${indent}${card}`)].join('\n\n') + (cards.length ? '\n' : '')
}

/**
 * Shows each app to connect once in a reply, as its own card. Agents often offer the same app twice, as a card and a link or
 * while working and again at the end, so the last offer stays: it is in the answer itself and its link is the newest.
 */
export function oneConnectCardPerApp(blocks: AssistantVisualBlock[]): AssistantVisualBlock[] {
  const claimed = new Set<string>()
  let changed = false
  const connector = (block: AssistantVisualBlock) =>
    block.kind === 'generated-ui' && block.part.data.kind === 'connector.connect' ? block.part.data : null
  const dropped = new Set<number>()
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const data = connector(blocks[index]!)
    if (!data) continue
    const keys = [data.serviceName, data.slug].filter((name) => name !== undefined).map(connectKey)
    if (keys.some((key) => claimed.has(key))) dropped.add(index)
    for (const key of keys) claimed.add(key)
  }
  const next = [...blocks]
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]!
    if (block.kind !== 'text' || !/\[\W*connect\s/i.test(block.text)) continue
    // The last link in the block wins too, so count its links before placing them in reading order.
    const left = new Map<string, number>()
    mapProse(block.text, (line) => {
      for (const match of line.matchAll(CONNECT_LINK)) {
        const name = connectServiceName(match[2]!)
        if (name) left.set(connectKey(name), (left.get(connectKey(name)) ?? 0) + 1)
      }
      return line
    })
    const text = mapProse(block.text, (line) => placeCards(line, (key) => {
      left.set(key, left.get(key)! - 1)
      return !claimed.has(key) && left.get(key) === 0
    }))
    for (const key of left.keys()) claimed.add(key)
    if (text === block.text) continue
    changed = true
    if (text.trim()) next[index] = { ...block, text }
    else dropped.add(index)
  }
  return changed || dropped.size ? next.filter((_, index) => !dropped.has(index)) : blocks
}
