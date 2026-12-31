/** Reads huge text files piece by piece, so only one chat is held at a time. */

export class NotAListError extends Error {}
export class CutShortError extends Error {}

async function* text(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const piece = decoder.decode(value, { stream: true })
      if (piece) yield piece
    }
    const rest = decoder.decode()
    if (rest) yield rest
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

const QUOTE = 0x22, ESCAPE = 0x5c, COMMA = 0x2c, OPEN_LIST = 0x5b, CLOSE_LIST = 0x5d, OPEN_OBJECT = 0x7b, CLOSE_OBJECT = 0x7d

/** Follows one item's quotes and brackets. Says when a character outside them ends the item, or the whole list. */
function itemEnds() {
  let depth = 0, quoted = false, escaped = false
  const insideQuotes = (code: number) => {
    if (escaped) escaped = false
    else if (code === ESCAPE) escaped = true
    else if (code === QUOTE) quoted = false
  }
  return (code: number): 'item' | 'list' | null => {
    if (quoted) { insideQuotes(code); return null }
    if (code === QUOTE) { quoted = true; return null }
    if (code === OPEN_OBJECT || code === OPEN_LIST) { depth++; return null }
    if (depth > 0) {
      if (code === CLOSE_OBJECT || code === CLOSE_LIST) depth--
      return null
    }
    return code === COMMA ? 'item' : code === CLOSE_LIST ? 'list' : null
  }
}

/** Where the list starts in the first text that isn't blank, or -1 while there is only blank text. */
function listStart(piece: string): number {
  const at = piece.search(/[^\s\uFEFF]/)
  if (at !== -1 && piece.charCodeAt(at) !== OPEN_LIST) throw new NotAListError()
  return at
}

function parsedItem(source: string): { value: unknown } | null {
  if (!source.trim()) return null
  try { return { value: JSON.parse(source) as unknown } } catch { return { value: undefined } }
}

/** Every item of a top-level JSON list, parsed one at a time. An item that isn't valid JSON arrives as undefined. */
export async function* jsonListItems(stream: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  let started = false
  let item: string[] = []
  const ends = itemEnds()
  for await (const piece of text(stream)) {
    let from = 0
    if (!started) {
      const start = listStart(piece)
      if (start === -1) continue
      started = true
      from = start + 1
    }
    for (let at = from; at < piece.length; at++) {
      const end = ends(piece.charCodeAt(at))
      if (!end) continue
      const parsed = parsedItem(item.join('') + piece.slice(from, at))
      item = []
      from = at + 1
      if (parsed) yield parsed.value
      if (end === 'list') return
    }
    item.push(piece.slice(from))
  }
  throw started ? new CutShortError() : new NotAListError()
}

/** The text between one `mark` and the next, without what comes before the first. */
export async function* sections(stream: ReadableStream<Uint8Array>, mark: string): AsyncGenerator<string> {
  let held = '', started = false
  for await (const piece of text(stream)) {
    held += piece
    let next: number
    while ((next = held.indexOf(mark)) !== -1) {
      if (started) yield held.slice(0, next)
      started = true
      held = held.slice(next + mark.length)
    }
    // Before the first mark, only enough is kept to notice one split across two pieces.
    if (!started) held = held.slice(-mark.length)
  }
  if (started) yield held
}
