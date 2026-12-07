'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ToolVisualBlock } from '@overlay/chat-core'
import type { LocalThreadActivity, LocalThreadEdits } from '@overlay/desktop-bridge'
import { useLocalThreadOwner, useLocalThreadPages } from '@/components/desktop/useLocalThreads'
import { mergeNewestCalls, toolCallBlock, withLiveCalls } from './private-thread-activity'

/** A running reply saves after each step, which can be many a second. */
const REFRESH_AFTER_MS = 500

export type ActivityPager = { hasMore: boolean; loading: boolean; load(): void }
export type PrivateThreadActivity = {
  /** False outside Overlay Desktop and in apps without `localThreadPages`: read the transcript in the page instead. */
  available: boolean
  /** Nothing has loaded yet. */
  loading: boolean
  error: string | null
  plan: LocalThreadActivity['plan']
  /** A private thread keeps only its newest plan. */
  plans: Array<NonNullable<LocalThreadActivity['plan']>>
  /** For the whole thread, however little of it is loaded. */
  totals: LocalThreadActivity['totals']
  /** Oldest first, up to the newest call. */
  calls: ToolVisualBlock[]
  olderCalls: ActivityPager
  /** In the order the files were first changed. */
  edits: LocalThreadEdits['edits']
  moreEdits: ActivityPager
}

type Loaded = LocalThreadActivity & LocalThreadEdits & { threadId: string }

/**
 * What a private thread's agent did, for the panel's Progress and Changes. The computer keeps it for the whole thread,
 * so it doesn't depend on which messages are loaded, and returns it in pages.
 */
export function usePrivateThreadActivity({ workspaceId, threadId, live }: {
  workspaceId: string | null | undefined
  /** Null when there's no private thread, or nothing shows its activity. */
  threadId: string | null
  /** The latest reply while it runs or waits for approval (the last message of `useRoomTranscript`), to show a call before its step is saved. */
  live?: { id: string; parts?: unknown[] } | null
}): PrivateThreadActivity {
  const bridge = useLocalThreadPages()
  const owner = useLocalThreadOwner(workspaceId)
  const available = Boolean(bridge && owner && threadId)
  const [state, setState] = useState<Loaded | null>(null)
  const [error, setError] = useState<{ threadId: string; message: string } | null>(null)
  const [loadingPage, setLoadingPage] = useState<'calls' | 'edits' | null>(null)
  const loaded = state?.threadId === threadId ? state : null
  const latest = useRef(loaded)
  useEffect(() => { latest.current = loaded }, [loaded])
  // Reads run one at a time, so a slow one can't replace a newer one.
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const run = useCallback((read: () => Promise<((current: Loaded | null) => Loaded | null) | null>) => {
    const next = queue.current.then(read).then((change) => {
      if (change) setState(change)
      setError(null)
    }, (reason: unknown) => {
      if (threadId) setError({ threadId, message: reason instanceof Error ? reason.message : 'Couldn’t load the activity.' })
    })
    queue.current = next
    return next
  }, [threadId])

  useEffect(() => {
    if (!bridge || !owner || !threadId) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const thread = { owner, threadId }
    const refresh = () => void run(async () => {
      if (!live) return null
      const shown = latest.current?.edits.length ?? 0
      const [newest, editPage] = await Promise.all([
        bridge.call('localThreads.activity', thread), bridge.call('localThreads.edits', thread),
      ])
      // Any file can have changed again, so this reads as many as are shown.
      const edits = [...editPage.edits]
      let { next } = editPage
      while (live && next && edits.length < shown) {
        const page: LocalThreadEdits = await bridge.call('localThreads.edits', { ...thread, after: next })
        edits.push(...page.edits)
        next = page.next
      }
      if (!live) return null
      return current => ({
        ...newest, ...(current?.threadId === threadId ? mergeNewestCalls(current, newest) : {}), edits, next, threadId,
      })
    })
    const later = () => { timer ??= setTimeout(() => { timer = null; refresh() }, REFRESH_AFTER_MS) }
    refresh()
    const offTurn = bridge.on('localThreads.turn', (event) => { if (event.threadId === threadId) later() })
    const offChunk = bridge.on('localThreads.chunk', (event) => {
      if (event.threadId === threadId && event.chunk.type === 'finish-step') later()
    })
    return () => {
      live = false
      if (timer) clearTimeout(timer)
      offTurn()
      offChunk()
    }
  }, [bridge, owner, run, threadId])

  const load = useCallback((kind: 'calls' | 'edits') => {
    if (!bridge || !owner || !threadId) return
    const thread = { owner, threadId }
    setLoadingPage(kind)
    void run(async () => {
      const { older, next } = latest.current ?? {}
      if (kind === 'calls' && older) {
        const page = await bridge.call('localThreads.activity', { ...thread, before: older })
        return current => current?.threadId === threadId && current.older === older
          ? { ...current, calls: [...page.calls, ...current.calls], older: page.older } : current
      }
      if (kind === 'edits' && next) {
        const page = await bridge.call('localThreads.edits', { ...thread, after: next })
        return current => current?.threadId === threadId && current.next === next
          ? { ...current, edits: [...current.edits, ...page.edits], next: page.next } : current
      }
      return null
    }).then(() => setLoadingPage(null))
  }, [bridge, owner, run, threadId])

  const saved = useMemo(() => (loaded?.calls ?? []).map(toolCallBlock), [loaded?.calls])
  const { calls, added } = useMemo(() => withLiveCalls(saved, live), [live, saved])
  const totals = loaded?.totals ?? NO_TOTALS
  return {
    available,
    loading: available && !loaded && !error,
    error: error?.threadId === threadId ? error?.message ?? null : null,
    plan: loaded?.plan ?? null,
    plans: loaded?.plan ? [loaded.plan] : [],
    totals: added ? { ...totals, calls: totals.calls + added } : totals,
    calls,
    olderCalls: { hasMore: Boolean(loaded?.older), loading: loadingPage === 'calls', load: () => load('calls') },
    edits: loaded?.edits ?? NO_EDITS,
    moreEdits: { hasMore: Boolean(loaded?.next), loading: loadingPage === 'edits', load: () => load('edits') },
  }
}

const NO_TOTALS: LocalThreadActivity['totals'] = { calls: 0, files: 0, added: 0, removed: 0 }
const NO_EDITS: LocalThreadEdits['edits'] = []
