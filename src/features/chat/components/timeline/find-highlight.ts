import { searchSpots } from '@/shared/chat/search-text'

/** Every message row of a thread, whichever kind of thread it is. */
export const THREAD_ROW = '[data-room-message], [data-exchange-turn]'
/** Buttons, hidden labels and names aren't what was said. */
const NOT_SAID = 'button, [aria-hidden="true"], .sr-only, kbd, style, script, textarea'

/** The places in one row that match, as ranges. Words can be split between elements, by bold text for example. */
export function rangesIn(row: Element, query: string): Range[] {
  const nodes: Array<{ start: number; node: Text }> = []
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
  let text = ''
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (node.parentElement?.closest(NOT_SAID)) continue
    nodes.push({ start: text.length, node })
    text += node.data
  }
  const place = (index: number) => {
    const found = nodes.findLast(({ start }) => start <= index)!
    return [found.node, index - found.start] as const
  }
  return searchSpots(text, query).map(([from, to]) => {
    const range = document.createRange()
    const [endNode, end] = place(to - 1)
    range.setStart(...place(from))
    range.setEnd(endNode, end + 1)
    return range
  })
}

/** Marks every match without touching the text's elements, which would disturb a reply that is still streaming. */
export function paintFind(query: string, current: Element | null): void {
  if (typeof CSS === 'undefined' || !CSS.highlights) return
  const others: Range[] = []
  const here: Range[] = []
  if (query) {
    for (const row of document.querySelectorAll(THREAD_ROW)) {
      if (row.parentElement?.closest(THREAD_ROW)) continue
      const isCurrent = Boolean(current && (row === current || row.contains(current)))
      ;(isCurrent ? here : others).push(...rangesIn(row, query))
    }
  }
  CSS.highlights.set('find', new Highlight(...others))
  CSS.highlights.set('find-at', new Highlight(...here))
}

export function clearFind(): void {
  if (typeof CSS === 'undefined' || !CSS.highlights) return
  CSS.highlights.delete('find')
  CSS.highlights.delete('find-at')
}
