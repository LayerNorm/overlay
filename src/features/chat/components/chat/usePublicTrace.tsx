'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { normalizeTranscriptAssistantParts, type AssistantVisualBlock } from '@overlay/chat-core'
import { Button } from '@overlay/ui/primitives'
import { assistantAnswerCut, assistantPartsIncomplete } from '@/shared/chat/persist-assistant-turn'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { mergeTrace, readPublicTrace } from './public-trace'

type Trace = {
  /** Every page loaded so far, oldest first. */
  parts: readonly unknown[]
  legacy: boolean
  /** The next page up, or null when the whole trace is loaded. */
  earlier: number | null
}
type TraceState = { key: string; status: 'ready' | 'error'; trace: Trace | null }

/**
 * What a finished reply shows when its work is opened. A reply saved in full shows at once and asks the server for
 * nothing. One that was shortened loads its stored steps newest first, a page at a time: they replace their shortened
 * copies without asking, and steps from before the saved ones load when the reader asks for them.
 */
export function usePublicTrace({ messageId, enabled, parts, blocks, terminalState = 'completed' }: {
  messageId?: string | null
  enabled: boolean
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
  const incomplete = useMemo(() => Boolean(enabled && messageId && assistantPartsIncomplete(saved)), [enabled, messageId, saved])
  // A reply that runs again keeps its id, so its steps must load again.
  const key = incomplete ? messageId! : ''
  const [shownKey, setShownKey] = useState(key)
  if (shownKey !== key) {
    setShownKey(key)
    setState(null)
    setAsked(false)
    setWholeReply(false)
  }
  const current = state?.key === key ? state : null
  const trace = current?.trace ?? null
  const merged = useMemo(() => trace
    ? mergeTrace(saved, trace.parts, trace.earlier === null)
    : { parts: saved, reachedSaved: false }, [saved, trace])
  const hasMore = !current || (trace !== null && trace.earlier !== null)
  // Once the saved steps are whole, more pages only matter if whole steps were left out, and only when asked for.
  const repairing = !merged.reachedSaved && (!trace || assistantPartsIncomplete(merged.parts))
  const loading = showing && incomplete && hasMore && current?.status !== 'error'
    && (repairing || asked)
  const before = trace?.earlier ?? null

  useEffect(() => {
    if (!loading) return
    const controller = new AbortController()
    const query = `messageId=${encodeURIComponent(key)}${before === null ? '' : `&before=${before}`}`
    void overlayAppClient.request(`/api/v1/conversations/trace?${query}`, { signal: controller.signal })
      .then(readPublicTrace).then((page) => {
        if (controller.signal.aborted) return
        setState((previous) => {
          const loaded = previous?.key === key ? previous.trace : null
          if (!page) return { key, status: 'ready', trace: loaded ? { ...loaded, earlier: null } : null }
          return { key, status: 'ready', trace: {
            parts: [...page.parts, ...(loaded?.parts ?? [])],
            legacy: page.legacy || loaded?.legacy === true,
            earlier: page.earlier,
          } }
        })
        setAsked(false)
      }).catch(() => {
        if (!controller.signal.aborted) {
          setState((previous) => ({ key, status: 'error', trace: previous?.key === key ? previous.trace : null }))
        }
      })
    return () => controller.abort()
  }, [before, key, loading])

  const normalized = useMemo(() => trace && merged.parts !== saved
    ? normalizeTranscriptAssistantParts(merged.parts, { terminalState }) : null, [merged.parts, saved, terminalState, trace])
  const full = showing && incomplete && normalized !== null && normalized.blocks.length > 0
  const shown = useMemo(() => full ? withSavedExtras(normalized.blocks, blocks) : blocks, [blocks, full, normalized])

  let workDetails: ReactNode = null
  if (showing && incomplete) {
    if (current?.status === 'error') {
      workDetails = (
        <p role="status" className="text-xs text-(--muted)">Couldn’t load the earlier steps.{' '}
          <Button variant="link" className="h-auto p-0 text-xs"
            onClick={() => setState(trace ? { key, status: 'ready', trace } : null)}>Retry</Button>
        </p>
      )
    } else if (loading) {
      workDetails = <p role="status" className="text-xs text-(--muted)">Loading earlier steps…</p>
    } else if (trace && trace.earlier !== null && merged.reachedSaved) {
      workDetails = (
        <Button variant="link" className="h-auto justify-start p-0 text-xs text-(--muted)"
          onClick={() => setAsked(true)}>Show earlier steps</Button>
      )
    } else if (full && trace?.legacy) {
      workDetails = <p className="text-xs text-(--muted)">Some older tool results weren’t saved in full.</p>
    }
  }
  const cut = useMemo(() => incomplete && assistantAnswerCut(merged.parts), [incomplete, merged.parts])
  return {
    /** Shown with the reply whether or not its work is open. */
    replyDetails: wholeReply && !expanded ? workDetails : cut && !showing ? (
      <Button variant="link" className="h-auto justify-start p-0 text-xs text-(--muted)"
        onClick={() => setWholeReply(true)}>Show the full reply</Button>
    ) : null,
    blocks: shown,
    sources: full ? normalized.sources : undefined,
    onWorkExpandedChange: setExpanded,
    workDetails,
  }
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
