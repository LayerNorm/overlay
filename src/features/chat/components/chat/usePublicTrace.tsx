'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { withoutLegacyCompletionCheck, normalizeTranscriptAssistantParts, type AssistantVisualBlock } from '@overlay/chat-core'
import { Button } from '@overlay/ui/primitives'
import { assistantAnswerCut, assistantPartsIncomplete } from '@/shared/chat/persist-assistant-turn'
import { withoutReplacedAnswers } from '@/shared/chat/step-text-join'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { isOmission, mergeLiveTrace, mergeTrace, readPublicTrace } from './public-trace'

type Trace = {
  /** Every page loaded so far, oldest first. */
  parts: readonly unknown[]
  legacy: boolean
  /** The next page up, or null when the whole trace is loaded. */
  earlier: number | null
}
type TraceState = { key: string; status: 'ready' | 'error'; trace: Trace | null }

function loadedTrace(state: TraceState | null, key: string): Trace | null {
  return state?.key === key ? state.trace : null
}

/** Adds the page before what is loaded. Without one, there is nothing earlier. */
function withPage(loaded: Trace | null, page: Trace | null): Trace | null {
  if (!page) return loaded && { ...loaded, earlier: null }
  return {
    parts: [...page.parts, ...(loaded?.parts ?? [])],
    legacy: page.legacy || loaded?.legacy === true,
    earlier: page.earlier,
  }
}

/** Whether another page is needed: an opened reply shows every step it took, so pages load until the first one. */
function needsPage(state: TraceState | null): boolean {
  if (!state) return true
  const { status, trace } = state
  return status !== 'error' && trace !== null && trace.earlier !== null
}

/** The old checker could write several updates after a complete answer. The trace
 * before sequence zero returns just the authoritative result without downloading tools. */
function useCheckedAnswer(messageId: string | null | undefined, saved: readonly unknown[], blocks: AssistantVisualBlock[]) {
  const legacy = useMemo(() => saved.some(part => {
    const item = part as { type?: string; text?: string } | null
    return (item?.type === 'text' || item?.type === 'output-text') && typeof item.text === 'string'
      && withoutLegacyCompletionCheck(item.text) !== item.text
  }), [saved])
  const key = legacy && messageId ? messageId : ''
  const [state, setState] = useState<TraceState | null>(null)
  useTracePage(Boolean(key) && state?.key !== key, messageId, 0, key, setState)
  const page = key ? loadedTrace(state, key) : null
  return useMemo(() => {
    if (!page) return null
    const answer = normalizeTranscriptAssistantParts(page.parts).blocks.find(block => block.kind === 'text')
    if (!answer) return null
    // Prefer the saved block for longer answers (the run summary stops at 8,000 characters).
    const index = blocks.findLastIndex(block => block.kind === 'text' && block.text.includes(answer.text))
    if (index < 0) return [...blocks, answer]
    const original = blocks[index]!
    const result = answer.text.length >= 8000 ? original : answer
    return [...blocks.slice(0, index), result, ...blocks.slice(index + 1).filter(block => block.kind !== 'text')]
  }, [blocks, page])
}

/**
 * What a reply shows when its work is opened. A reply saved in full shows at once and asks the server for nothing.
 * One that was shortened loads its stored steps newest first, a page at a time, until every step is there: they replace
 * their shortened copies and add the ones left out when it was saved. A reply still running
 * (`live`) shows the stored steps followed by its newest live ones, so a long run never hides its earlier steps.
 */
export function usePublicTrace({ messageId, enabled, live = false, parts, blocks, terminalState = 'completed' }: {
  messageId?: string | null
  enabled: boolean
  /** The reply is still running. */
  live?: boolean
  /** The reply as it was saved. */
  parts: readonly unknown[] | undefined
  blocks: AssistantVisualBlock[]
  terminalState?: 'completed' | 'error' | 'cancelled' | 'interrupted'
}) {
  const [expanded, setExpanded] = useState(false)
  /** The reader asked for the rest of an answer that was cut. */
  const [wholeReply, setWholeReply] = useState(false)
  const showing = expanded || wholeReply
  const [state, setState] = useState<TraceState | null>(null)
  const saved = useMemo(() => parts ?? [], [parts])
  const checked = useCheckedAnswer(enabled && !live && terminalState === 'completed' ? messageId : null, saved, blocks)
  const omitted = useMemo(() => saved.some(isOmission), [saved])
  const incomplete = useMemo(() => Boolean((enabled || live) && messageId && (omitted || assistantPartsIncomplete(saved))),
    [enabled, live, messageId, omitted, saved])
  // A reply that runs again keeps its id, and one that finishes has steps a live load didn't, so its steps load again.
  const key = incomplete ? `${live ? 'live' : 'saved'}:${messageId}` : ''
  const [shownKey, setShownKey] = useState(key)
  if (shownKey !== key) {
    setShownKey(key)
    setState(null)
    setWholeReply(false)
  }
  const { current, trace, merged, loading } = useMergedTrace({ state, key, live, saved,
    open: showing && incomplete, messageId, setState })

  const normalized = useMemo(() => trace && merged.parts !== saved
    ? normalizeTranscriptAssistantParts(merged.parts, { terminalState }) : null, [merged.parts, saved, terminalState, trace])
  const full = showing && incomplete && normalized !== null && normalized.blocks.length > 0
  const shown = useMemo(() => full ? withSavedExtras(normalized.blocks, blocks) : blocks, [blocks, full, normalized])

  const workDetails = showing && incomplete ? traceDetails({
    failed: current?.status === 'error', loading, full, trace,
    missing: current?.status === 'ready' && (!trace?.parts.length || !full) && omitted,
    onRetry: () => setState(current?.trace ? { key, status: 'ready', trace: current.trace } : null),
  }) : null
  const cut = useMemo(() => incomplete && assistantAnswerCut(merged.parts), [incomplete, merged.parts])
  return {
    /** Shown with the reply whether or not its work is open. */
    replyDetails: wholeReply && !expanded ? workDetails : cut && !showing ? (
      <Button variant="link" className="h-auto justify-start p-0 text-xs"
        onClick={() => setWholeReply(true)}>Show the full reply</Button>
    ) : null,
    hasEarlierTrace: incomplete && omitted,
    blocks: !showing && checked ? checked : shown,
    sources: full ? normalized.sources : undefined,
    onWorkExpandedChange: setExpanded,
    workDetails,
  }
}

type SetTrace = React.Dispatch<React.SetStateAction<TraceState | null>>

function useMergedTrace({ state, key, live, saved, open, messageId, setState }: {
  state: TraceState | null
  key: string
  live: boolean
  saved: readonly unknown[]
  open: boolean
  messageId?: string | null
  setState: SetTrace
}) {
  const current = state?.key === key ? state : null
  const loaded = current?.trace ?? null
  const trace = useMemo(() => loaded && { ...loaded, parts: withoutReplacedAnswers(loaded.parts) }, [loaded])
  const merged = useMemo(() => !trace ? { parts: saved, reachedSaved: false, stale: false }
    : live ? mergeLiveTrace(saved, trace.parts, trace.earlier === null)
      : { ...mergeTrace(saved, trace.parts, trace.earlier === null), stale: false }, [live, saved, trace])
  useRefreshMovedWindow(live && merged.parts !== saved && !merged.stale,
    merged.stale && current?.status === 'ready', () => setState(null))
  const loading = open && needsPage(current)
  const before = trace?.earlier ?? null

  useTracePage(loading, messageId, before, key, setState)
  return { current, trace, merged, loading }
}

function useTracePage(loading: boolean, messageId: string | null | undefined, before: number | null,
  key: string, setState: SetTrace) {
  useEffect(() => {
    if (!loading) return
    const controller = new AbortController()
    const query = `messageId=${encodeURIComponent(messageId ?? '')}${before === null ? '' : `&before=${before}`}`
    void overlayAppClient.request(`/api/v1/conversations/trace?${query}`, { signal: controller.signal })
      .then(readPublicTrace).then((page) => {
        if (controller.signal.aborted) return
        setState((previous) => ({ key, status: 'ready', trace: withPage(loadedTrace(previous, key), page) }))
      }).catch(() => {
        if (!controller.signal.aborted) {
          setState((previous) => ({ key, status: 'error', trace: loadedTrace(previous, key) }))
        }
      })
    return () => controller.abort()
  }, [before, key, loading, messageId, setState])
}

function useRefreshMovedWindow(overlaps: boolean, stale: boolean, reset: () => void) {
  // Refresh only when a previously overlapping live window moves past the loaded steps.
  // A snapshot with no shared calls from the outset must not refetch indefinitely.
  const [matched, setMatched] = useState(false)
  if (matched !== overlaps) {
    setMatched(overlaps)
    if (matched && stale) reset()
  }
}

/** What is loading, missing or still to load, shown above the steps. */
function traceDetails({ failed, loading, full, trace, missing, onRetry }: {
  failed: boolean
  loading: boolean
  full: boolean
  trace: Trace | null
  /** The reply was shortened and has no stored steps to fill it in. */
  missing: boolean
  onRetry: () => void
}): ReactNode {
  if (failed) {
    return (
      <p role="status" className="text-xs text-(--muted)">Couldn’t load the earlier steps.{' '}
        <Button variant="link" className="h-auto p-0 text-xs" onClick={onRetry}>Retry</Button>
      </p>
    )
  }
  if (loading) return <p role="status" className="text-xs text-(--muted)">Loading earlier steps…</p>
  if (missing) return <p className="text-xs text-(--muted)">The earliest steps of this reply weren’t kept.</p>
  return full && trace?.legacy ? <p className="text-xs text-(--muted)">Some older tool results weren’t saved in full.</p> : null
}

/** The loaded steps, plus sources and files only the saved reply has. An edited draft keeps its saved version. */
function withSavedExtras(loaded: AssistantVisualBlock[], saved: AssistantVisualBlock[]): AssistantVisualBlock[] {
  const savedUi = new Map(saved.flatMap(block => block.kind === 'generated-ui' ? [[block.part.id, block] as const] : []))
  const blocks = loaded.map(block => block.kind === 'generated-ui' ? savedUi.get(block.part.id) ?? block : block)
  const extras = saved.filter(block => (
    block.kind === 'source' && !blocks.some(other => other.kind === 'source' && other.id === block.id)
    || block.kind === 'file' && !blocks.some(other => other.kind === 'file' && other.url === block.url)
    || block.kind === 'generated-ui' && !blocks.some(other => other.kind === 'generated-ui' && other.part.id === block.part.id)
  ))
  return [...blocks, ...extras]
}
