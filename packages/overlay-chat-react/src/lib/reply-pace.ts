import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { TOOL_UI_DONE_STATES, type AssistantVisualBlock } from '@overlay/chat-core'
import { canAnimate } from './reduced-motion'

/** Steps that start together appear one after another, this far apart. */
const NEXT_STEP_MS = 170
/** After a step ends, its check draws and the line below opens before anything follows. */
const AFTER_STEP_MS = 280
/** A step is seen working for at least this long, however fast it was. */
const MIN_WORKING_MS = 420
/** With more than this waiting, the reply has fallen behind (or was loaded, not written), so it catches up at once. */
const MAX_WAITING = 8
/** How long the end of a reply has to finish moving. */
const SETTLE_MS = 600

/** How long to wait before showing what follows `tail`, or null while its words are still being revealed. */
export function delayAfter(tail: AssistantVisualBlock | undefined, writing: boolean, held: readonly string[]): number | null {
  if (tail?.kind === 'text') return writing ? null : 0
  if (tail?.kind !== 'tool') return 0
  return TOOL_UI_DONE_STATES.has(tail.state) && !held.includes(tail.key) ? AFTER_STEP_MS : NEXT_STEP_MS
}

/** The first `shown` blocks. A step in `held` still reads as working, though it has already finished. */
export function pacedBlocks(blocks: AssistantVisualBlock[], shown: number, held: readonly string[]): AssistantVisualBlock[] {
  const visible = shown < blocks.length ? blocks.slice(0, shown) : blocks
  if (!visible.some((block) => isHeld(block, held))) return visible
  return visible.map((block) => block.kind === 'tool' && isHeld(block, held)
    ? { ...block, state: 'input-available', toolOutput: undefined }
    : block)
}

const isHeld = (block: AssistantVisualBlock, held: readonly string[]) =>
  block.kind === 'tool' && block.state === 'output-available' && held.includes(block.key)

/**
 * Shows a live reply one thing at a time: text finishes before the step after it appears, and steps that arrive together
 * take turns. What was there when the reply opened, and every reply that is not live, shows at once.
 */
export function useReplyPace(blocks: AssistantVisualBlock[], isStreaming: boolean) {
  const [shown, setShown] = useState(blocks.length)
  const [held, setHeld] = useState<readonly string[]>([])
  const [writing, setWriting] = useState(false)
  const [arriving, setArriving] = useState(() => isStreaming && canAnimate())
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())

  if (isStreaming && !arriving && canAnimate()) setArriving(true)
  const waiting = blocks.length - shown
  if (waiting < 0 || (waiting > 0 && !arriving) || waiting > MAX_WAITING) setShown(blocks.length)

  const tail = blocks[shown - 1]
  const next = blocks[shown]
  const delay = arriving && next ? delayAfter(tail, writing, held) : null
  const nextTool = next?.kind === 'tool' ? next.key : null
  useEffect(() => {
    if (delay === null) return
    const pending = timers.current
    const timer = setTimeout(() => {
      setShown((count) => count + 1)
      if (!nextTool) return
      setHeld((keys) => [...keys, nextTool])
      const release = setTimeout(() => {
        pending.delete(release)
        setHeld((keys) => keys.filter((key) => key !== nextTool))
      }, MIN_WORKING_MS)
      pending.add(release)
    }, delay)
    return () => clearTimeout(timer)
  }, [delay, nextTool, shown])
  useEffect(() => {
    const pending = timers.current
    return () => { for (const timer of pending) clearTimeout(timer) }
  }, [])

  const finished = arriving && !isStreaming && !next && !writing && !held.length
  useEffect(() => {
    if (!finished) return
    const timer = setTimeout(() => setArriving(false), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [finished])

  return {
    blocks: useMemo(() => pacedBlocks(blocks, shown, held), [blocks, shown, held]),
    /** The reply is arriving on screen, so what is new may move. */
    arriving,
    /** The last text is still being revealed. */
    writing,
    onWriting: useCallback((value: boolean) => setWriting(value), []),
    /** More of the reply is here than is shown. */
    waiting: arriving && waiting > 0,
    /** Not everything has been shown yet, even if the agent is done. */
    unfinished: arriving && (waiting > 0 || held.length > 0),
  }
}
