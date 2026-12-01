'use client'

import { useCallback, useMemo, useState } from 'react'
import { useQueries } from 'convex/react'
import {
  getFunctionName, makeFunctionReference, type FunctionArgs, type FunctionReference, type FunctionReturnType,
} from 'convex/server'
import type { MessagePage, MessagePageRange, MessagePosition } from '@/shared/chat/message-position'
import {
  applyResults, createMessageWindow, keepPages, loadNewer, loadOlder, openAround, showLatest, windowPages, windowStatus,
  type MessageWindow,
} from '@/shared/chat/message-window'

type PageQuery = FunctionReference<'query'>
type MessageOf<Query extends PageQuery> = FunctionReturnType<Query> extends MessagePage<infer Message> ? Message : never
type Applied<Message> = ReadonlyMap<number, MessagePage<Message>>

export type LoadedRow<Message> = {
  message: Message
  position: MessagePosition
  /** The page it is on, for `keepPages`. */
  pageId: number
}

const pageKey = (id: number, range: MessagePageRange) => `${id}:${JSON.stringify(range)}`

/**
 * A live, movable part of a thread; `message-window.ts` has the rules. Each loaded page is its own subscription, so
 * dropping a page ends its subscription too. `args` is null until the reader may read the thread, and changing
 * `threadKey` starts again.
 */
export function useMessageWindow<Query extends PageQuery>({ query, args, threadKey, pageSize, firstLimit }: {
  query: Query
  args: Omit<FunctionArgs<Query>, keyof MessagePageRange> | null
  threadKey: string
  pageSize: number
  firstLimit?: number
}) {
  type Message = MessageOf<Query>
  type State = { threadKey: string; window: MessageWindow<Message>; applied: Applied<Message> }
  const start = (): State => ({ threadKey, window: createMessageWindow<Message>(pageSize, firstLimit), applied: new Map() })
  const [stored, setState] = useState<State>(start)
  const current = stored.threadKey === threadKey ? stored : start()

  const loaded = current.window
  // `api` makes a new reference each time it is read, and new queries on every render would never stop rendering.
  const name = getFunctionName(query)
  const queries = useMemo(() => args === null ? {} : Object.fromEntries(windowPages(loaded).map(({ id, range }) => [
    pageKey(id, range), { query: makeFunctionReference<'query'>(name), args: { ...args, ...range } },
  ])), [args, loaded, name])
  const answers = useQueries(queries) as Record<string, MessagePage<Message> | Error | undefined>

  const results = new Map<number, MessagePage<Message>>()
  for (const { id, range } of windowPages(loaded)) {
    const answer = answers[pageKey(id, range)]
    if (answer instanceof Error) throw answer
    if (answer) results.set(id, answer)
  }
  const changed = results.size !== current.applied.size || [...results].some(([id, result]) => current.applied.get(id) !== result)
  // Applied while rendering, so nothing is shown between a page changing and its new edges being set.
  const state = changed ? { ...current, window: applyResults(loaded, results, current.applied), applied: results } : current
  if (state !== stored) setState(state)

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
      pages.flatMap(({ id, rows }) => (rows ?? []).map(({ message, position }) => ({ message, position, pageId: id })))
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
