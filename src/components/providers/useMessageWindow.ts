'use client'

import { useCallback, useMemo, useState } from 'react'
import { useQueries } from 'convex/react'
import type { FunctionArgs, FunctionReference } from 'convex/server'
import type { MessagePage, MessagePageRange, MessagePosition } from '@/shared/chat/message-position'
import {
  applyResults, createMessageWindow, keepPages, loadNewer, loadOlder, openAround, showLatest, windowPages, windowStatus,
  type MessageWindow,
} from '@/shared/chat/message-window'

type PageQuery<Message> = FunctionReference<'query', 'public', never, MessagePage<Message>>
type Applied<Message> = ReadonlyMap<number, MessagePage<Message>>

export type LoadedRow<Message> = {
  message: Message
  /** The page it is on, for `keepPages`. */
  pageId: number
}

const pageKey = (id: number, range: MessagePageRange) => `${id}:${JSON.stringify(range)}`

/**
 * A live, movable part of a thread; `message-window.ts` has the rules. Each loaded page is its own subscription, so
 * dropping a page ends its subscription too. `args` is null until the reader may read the thread, and changing
 * `threadKey` starts again.
 */
export function useMessageWindow<Message>({ query, args, threadKey, pageSize, firstLimit }: {
  query: PageQuery<Message>
  args: Record<string, unknown> | null
  threadKey: string
  pageSize: number
  firstLimit?: number
}) {
  type State = { threadKey: string; window: MessageWindow<Message>; applied: Applied<Message> }
  const start = (): State => ({ threadKey, window: createMessageWindow<Message>(pageSize, firstLimit), applied: new Map() })
  const [stored, setState] = useState<State>(start)
  let state = stored
  if (state.threadKey !== threadKey) {
    state = start()
    setState(state)
  }

  const { window } = state
  const queries = useMemo(() => args === null ? {} : Object.fromEntries(windowPages(window).map(({ id, range }) => [
    pageKey(id, range), { query, args: { ...args, ...range } as unknown as FunctionArgs<PageQuery<Message>> },
  ])), [args, query, window])
  const answers = useQueries(queries) as Record<string, MessagePage<Message> | Error | undefined>

  const results = new Map<number, MessagePage<Message>>()
  for (const { id, range } of windowPages(window)) {
    const answer = answers[pageKey(id, range)]
    if (answer instanceof Error) throw answer
    if (answer) results.set(id, answer)
  }
  const changed = results.size !== state.applied.size || [...results].some(([id, result]) => state.applied.get(id) !== result)
  if (changed) {
    // Applied while rendering, so nothing is shown between a page changing and its new edges being set.
    state = { ...state, window: applyResults(window, results, state.applied), applied: results }
    setState(state)
  }

  const update = useCallback((change: (window: MessageWindow<Message>) => MessageWindow<Message>) => {
    setState((current) => {
      const next = change(current.window)
      return next === current.window ? current : { ...current, window: next }
    })
  }, [])
  const actions = useMemo(() => ({
    loadOlder: () => update(loadOlder),
    loadNewer: () => update(loadNewer),
    openAround: (position: MessagePosition) => update(current => openAround(current, position)),
    showLatest: () => update(showLatest),
    keepPages: (near: ReadonlySet<number>) => update(current => keepPages(current, near)),
  }), [update])

  const shown = state.window
  const view = useMemo(() => {
    const rowsOf = (pages: MessageWindow<Message>['live']): LoadedRow<Message>[] =>
      pages.flatMap(({ id, rows }) => (rows ?? []).map(({ message }) => ({ message, pageId: id })))
    const live = rowsOf(shown.live)
    return {
      ...windowStatus(shown),
      /** Newest first: the live end, then whatever is being read beyond the gap. */
      rows: shown.reading ? [...live, ...rowsOf(shown.reading)] : live,
      /** How many of `rows` come before the gap. */
      liveCount: live.length,
    }
  }, [shown])
  return { ...view, ...actions }
}
