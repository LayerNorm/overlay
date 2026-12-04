'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { normalizeTranscriptAssistantParts, type AssistantVisualBlock } from '@overlay/chat-core'
import { Button } from '@overlay/ui/primitives'
import { assistantAnswerCut, assistantPartsIncomplete } from '@/shared/chat/persist-assistant-turn'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { mergeLiveTrace, mergeTrace, readPublicTrace } from './public-trace'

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

/** Whether another page is needed: to make the saved steps whole, or because the reader `asked` for earlier ones. */
function needsPage(state: TraceState | null, merged: { parts: readonly unknown[]; reachedSaved: boolean }, asked: boolean): boolean {
  if (!state) return true
  const { status, trace } = state
  if (status === 'error' || !trace || trace.earlier === null) return false
  // Once the saved steps are whole, more pages only matter if whole steps were left out, and only when asked for.
  return asked || (!merged.reachedSaved && assistantPartsIncomplete(merged.parts))
}

/**
 * What a reply shows when its work is opened. A reply saved in full shows at once and asks the server for nothing.
 * One that was shortened loads its stored steps newest first, a page at a time: they replace their shortened copies
 * without asking, and steps from before the saved ones load when the reader asks for them. A reply still running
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
  /** The reader asked for the next page of steps from before the saved ones. */
  const [asked, setAsked] = useState(false)
  const saved = useMemo(() => parts ?? [], [parts])
  const incomplete = useMemo(() => Boolean((enabled || live) && messageId && assistantPartsIncomplete(saved)),
    [enabled, live, messageId, saved])
  // A reply that runs again keeps its id, and one that finishes has steps a live load didn't, so its steps load again.
  const key = incomplete ? `${live ? 'live' : 'saved'}:${messageId}` : ''
  const [shownKey, setShownKey] = useState(key)
  if (shownKey !== key) {
    setShownKey(key)
    setState(null)
    setAsked(false)
    setWholeReply(false)
  }
  const current = state?.key === key ? state : null
  const trace = current?.trace ?? null
  const merged = useMemo(() => !trace ? { parts: saved, reachedSaved: false, stale: false }
    : live ? mergeLiveTrace(saved, trace.parts, trace.earlier === null)
      : { ...mergeTrace(saved, trace.parts, trace.earlier === null), stale: false }, [live, saved, trace])
  if (merged.stale && current?.status === 'ready') setState(null)
  const loading = showing && incomplete && needsPage(current, merged, asked)
  const before = trace?.earlier ?? null

  useEffect(() => {
    if (!loading) return
    const controller = new AbortController()
    const query = `messageId=${encodeURIComponent(messageId ?? '')}${before === null ? '' : `&before=${before}`}`
    void overlayAppClient.request(`/api/v1/conversations/trace?${query}`, { signal: controller.signal })
      .then(readPublicTrace).then((page) => {
        if (controller.signal.aborted) return
        setState((previous) => ({ key, status: 'ready', trace: withPage(loadedTrace(previous, key), page) }))
        setAsked(false)
      }).catch(() => {
        if (!controller.signal.aborted) {
          setState((previous) => ({ key, status: 'error', trace: loadedTrace(previous, key) }))
        }
      })
    return () => controller.abort()
  }, [before, key, loading, messageId])

  const normalized = useMemo(() => trace && merged.parts !== saved
    ? normalizeTranscriptAssistantParts(merged.parts, { terminalState }) : null, [merged.parts, saved, terminalState, trace])
  const full = showing && incomplete && normalized !== null && normalized.blocks.length > 0
  const shown = useMemo(() => full ? withSavedExtras(normalized.blocks, blocks) : blocks, [blocks, full, normalized])

  const workDetails = showing && incomplete ? traceDetails({
    failed: current?.status === 'error', loading, full, trace, reachedSaved: merged.reachedSaved,
    onRetry: () => setState(trace ? { key, status: 'ready', trace } : null),
    onEarlier: () => setAsked(true),
  }) : null
  const cut = useMemo(() => incomplete && assistantAnswerCut(merged.parts), [incomplete, merged.parts])
  return {
    /** Shown with the reply whether or not its work is open. */
    replyDetails: wholeReply && !expanded ? workDetails : cut && !showing ? (
      <Button variant="link" className="h-auto justify-start p-0 text-xs"
        onClick={() => setWholeReply(true)}>Show the full reply</Button>
    ) : null,
    blocks: shown,
    sources: full ? normalized.sources : undefined,
    onWorkExpandedChange: setExpanded,
    workDetails,
  }
}

/** What is loading, missing or still to load, shown above the steps. */
function traceDetails({ failed, loading, full, trace, reachedSaved, onRetry, onEarlier }: {
  failed: boolean
  loading: boolean
  full: boolean
  trace: Trace | null
  reachedSaved: boolean
  onRetry: () => void
  onEarlier: () => void
}): ReactNode {
  if (failed) {
    return (
      <p role="status" className="text-xs text-(--muted)">Couldn’t load the earlier steps.{' '}
        <Button variant="link" className="h-auto p-0 text-xs" onClick={onRetry}>Retry</Button>
      </p>
    )
  }
  if (loading) return <p role="status" className="text-xs text-(--muted)">Loading earlier steps…</p>
  if (trace && trace.earlier !== null && reachedSaved) {
    return <Button variant="link" className="h-auto justify-start p-0 text-xs" onClick={onEarlier}>Show earlier steps</Button>
  }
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
