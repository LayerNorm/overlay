import { useEffect, useRef, useState } from 'react'
import { canAnimate } from './reduced-motion'

/** While text is arriving, stay about this far behind it. It is longer than the pause between server bursts, so neither shows. */
const LIVE_WINDOW_S = 1.15
/** Once no more text is coming, what is left is shown over about this long. */
const CLOSING_WINDOW_S = 0.6
/** Characters a second that even a small backlog moves at. */
const LIVE_FLOOR = 34
const CLOSING_FLOOR = 90
/** Speed changes this gradually, so a burst speeds the text up instead of making it jump. */
const SPEED_EASE_MS = 220
/** Re-render the markdown at most this often while revealing (about 30fps). */
const COMMIT_INTERVAL_MS = 32
/** Longer than this between frames means the tab was hidden, so there is nothing to animate. */
const HIDDEN_GAP_MS = 500
/** Text longer than this when it first shows was written before the reader got here. */
const MAX_FIRST_TEXT = 600
/** Languages without spaces have no word to finish, so stop looking for the end of one after this many characters. */
const MAX_WORD = 32

/** The new reveal speed, in characters a second, for text with `backlog` characters still to show. */
export function revealSpeed(speed: number, backlog: number, elapsedMs: number, closing: boolean): number {
  const wanted = closing
    ? Math.max(CLOSING_FLOOR, backlog / CLOSING_WINDOW_S)
    : Math.max(LIVE_FLOOR, backlog / LIVE_WINDOW_S)
  return speed + (wanted - speed) * (1 - Math.exp(-elapsedMs / SPEED_EASE_MS))
}

/**
 * How much of `text` to show when `shown` characters are visible and `budget` more are due. Always ends on a word
 * boundary so the transcript gains whole words, never half-typed ones.
 */
export function nextRevealLength(text: string, shown: number, budget: number): number {
  if (shown >= text.length) return text.length
  if (budget < 1) return shown
  let next = Math.min(text.length, shown + Math.floor(budget))
  const limit = Math.min(text.length, next + MAX_WORD)
  while (next < limit && !/\s/.test(text[next]!)) next += 1
  // Never stop between the two halves of an emoji.
  if (next < text.length && /[\uDC00-\uDFFF]/.test(text[next]!)) next += 1
  return next
}

/**
 * Paces streamed text. Server updates arrive in bursts (one every few hundred milliseconds); this reveals them word by
 * word at one steady speed, and finishes what is left quickly once no more is coming. Text present at mount shows at
 * once unless `fromStart`, and so does text that never streamed.
 */
export function useSmoothStreamText(text: string, isStreaming: boolean, { fromStart = false, closing = false }: {
  /** This text just arrived on screen, so its first words are paced too. */
  fromStart?: boolean
  /** Something else is waiting to follow this text. */
  closing?: boolean
} = {}): { text: string; revealing: boolean } {
  const [reveal, setReveal] = useState(() => {
    const animated = canAnimate()
    return {
      length: fromStart && animated && text.length <= MAX_FIRST_TEXT ? 0 : text.length,
      paced: (isStreaming || fromStart) && animated,
    }
  })
  if (isStreaming && !reveal.paced && canAnimate()) setReveal({ length: text.length, paced: true })
  // Once a finished text is all shown, later edits to it are not a stream.
  if (!isStreaming && reveal.paced && reveal.length >= text.length) setReveal({ length: text.length, paced: false })
  const length = reveal.paced ? Math.min(reveal.length, text.length) : text.length
  const behind = length < text.length
  const latest = useRef({ text, closing: closing || !isStreaming })
  useEffect(() => {
    latest.current = { text, closing: closing || !isStreaming }
  }, [text, closing, isStreaming])
  const pace = useRef({ shown: length, speed: 0, budget: 0 })

  useEffect(() => {
    if (!behind) return
    pace.current.shown = length
    let last = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const elapsed = now - last
      if (elapsed >= COMMIT_INTERVAL_MS) {
        last = now
        const { text: target, closing: ending } = latest.current
        const current = pace.current
        const shown = Math.min(current.shown, target.length)
        current.speed = revealSpeed(current.speed, target.length - shown, elapsed, ending)
        current.budget += (current.speed * elapsed) / 1000
        const next = elapsed > HIDDEN_GAP_MS ? target.length : nextRevealLength(target, shown, current.budget)
        // Finishing a word can overspend; the debt is paid before the next one.
        current.budget = next === target.length ? 0 : current.budget - (next - shown)
        current.shown = next
        if (next !== shown) setReveal((state) => ({ ...state, length: next }))
      }
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
    // `length` only says where to start: the loop keeps its own place while it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [behind])

  return { text: behind ? text.slice(0, length) : text, revealing: behind }
}
