import { type RefObject, useLayoutEffect } from 'react'
import { canAnimate } from './reduced-motion'

const FADE_MS = 620
/** `::highlight(reply-fade-1)` (faintest) to `reply-fade-10` in chat-surface.css: enough that no step is seen. */
const STEPS = 10

interface Arrival {
  from: number
  to: number
  at: number
}

/** Which fade step new text is on after `elapsed` ms, or 0 once it is fully shown. */
export function fadeStep(elapsed: number): number {
  if (elapsed >= FADE_MS) return 0
  const eased = 1 - (1 - Math.max(0, elapsed) / FADE_MS) ** 2
  return Math.min(STEPS, 1 + Math.floor(eased * STEPS))
}

/**
 * Fades in the text a streaming reply gains. It colors ranges with the CSS Custom Highlight API and never touches the
 * elements: wrapping words in spans breaks selecting text while a reply streams, and drops the selection when it ends.
 */
export function useWordFade(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const root = ref.current
    if (!active || !root || typeof Highlight === 'undefined' || !('highlights' in CSS)) return
    if (!canAnimate()) return

    // The iPhone app compiles without `dom.iterable`, which types these as the map and sets they are.
    const registry = CSS.highlights as unknown as Map<string, Set<Range>>
    const steps = Array.from({ length: STEPS }, (_, index) => {
      const name = `reply-fade-${index + 1}`
      const highlight = registry.get(name) ?? (new Highlight() as unknown as Set<Range>)
      registry.set(name, highlight)
      return highlight
    })
    // Text already there when the reply opens is readable at once.
    let shown = root.textContent?.length ?? 0
    let arrivals: Arrival[] = []
    let ranges: { range: Range; highlight: Set<Range> }[] = []
    let frame = 0

    const clear = () => {
      for (const { range, highlight } of ranges) highlight.delete(range)
      ranges = []
    }
    const paint = () => {
      frame = 0
      clear()
      const now = performance.now()
      arrivals = arrivals.filter((arrival) => fadeStep(now - arrival.at) > 0)
      const first = arrivals[0]
      if (!first) return
      // New text is at the end, so walk back from there and stop at the oldest text still fading.
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      walker.currentNode = lastNode(root)
      let end = root.textContent?.length ?? 0
      let node = walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode : walker.previousNode()
      while (node && end > first.from) {
        const start = end - (node as Text).length
        for (const arrival of arrivals) {
          const from = Math.max(arrival.from, start)
          const to = Math.min(arrival.to, end)
          if (from >= to) continue
          const range = document.createRange()
          range.setStart(node, from - start)
          range.setEnd(node, to - start)
          const highlight = steps[fadeStep(now - arrival.at) - 1]!
          highlight.add(range)
          ranges.push({ range, highlight })
        }
        end = start
        node = walker.previousNode()
      }
      frame = requestAnimationFrame(paint)
    }
    // Mutation callbacks run before the browser paints, so new text never flashes at full strength first.
    const observer = new MutationObserver(() => {
      const length = root.textContent?.length ?? 0
      if (length > shown) arrivals.push({ from: shown, to: length, at: performance.now() })
      shown = length
      cancelAnimationFrame(frame)
      paint()
    })
    observer.observe(root, { childList: true, characterData: true, subtree: true })
    // The last words finish their fade after the reply ends; the loop then clears itself and stops.
    return () => observer.disconnect()
  }, [ref, active])
}

function lastNode(root: Node): Node {
  let node = root
  while (node.lastChild) node = node.lastChild
  return node
}
