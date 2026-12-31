import { useEffect, useRef, useState } from 'react'
import { getFunctionName, makeFunctionReference, type FunctionArgs, type FunctionReference, type FunctionReturnType, type PaginationResult } from 'convex/server'
import { subscribeConvex } from '../services/convexClient'

// Convex's own hooks take any arguments here too.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Paged<Row> = FunctionReference<'query', 'public', any, PaginationResult<Row>>
type Page<Row> = { rows: Row[]; next: string; done: boolean }

/**
 * A list a page at a time, live. Unlike Convex's own hook it reports a page that did not load instead of throwing, which
 * would take the whole screen down with it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useLivePages<Q extends Paged<any>>(query: Q, args: Omit<FunctionArgs<Q>, 'paginationOpts'> | null, size: number) {
  type Row = FunctionReturnType<Q>['page'][number]
  const name = getFunctionName(query)
  const key = args === null ? null : JSON.stringify([name, args, size])
  const [state, setState] = useState<{ key: string | null; pages: Page<Row>[]; asked: number; failed: boolean }>({ key: null, pages: [], asked: 1, failed: false })
  const now = state.key === key ? state : { key, pages: [], asked: 1, failed: false }
  const stops = useRef<Array<() => void>>([])

  useEffect(() => () => {
    for (const stop of stops.current) stop()
    stops.current = []
  }, [key])

  const at = now.pages.length
  const last = now.pages[at - 1]
  const wanted = key !== null && at < now.asked && !last?.done && !now.failed
  const cursor = last?.next ?? null
  useEffect(() => {
    if (!wanted || key === null) return
    const [, given] = JSON.parse(key) as [string, Record<string, unknown>]
    const change = (next: (pages: Page<Row>[]) => { pages: Page<Row>[]; failed: boolean }) => setState((before) => {
      const same = before.key === key ? before : { key, pages: [], asked: 1, failed: false }
      return { ...same, ...next(same.pages) }
    })
    const stop = subscribeConvex(
      makeFunctionReference<'query'>(name) as unknown as Q,
      { ...given, paginationOpts: { numItems: size, cursor } } as FunctionArgs<Q>,
      (value) => {
        const page = value as PaginationResult<Row>
        change((pages) => {
          const next = [...pages]
          // Where the page after it starts stays as it was read, so a change here doesn't ask for that one again.
          next[at] = pages[at] ? { ...pages[at], rows: page.page } : { rows: page.page, next: page.continueCursor, done: page.isDone }
          return { pages: next, failed: false }
        })
      },
      () => change((pages) => ({ pages, failed: !pages[at] })),
    )
    stops.current[at] = stop
    // Every page stays live until the list changes, so this doesn't stop it.
  }, [wanted, key, name, size, at, cursor])

  const more = Boolean(last && !last.done && !now.failed)
  return {
    pages: now.pages,
    canLoadMore: more && now.asked <= at,
    loading: wanted,
    failed: now.failed,
    done: Boolean(last?.done),
    loadMore: () => setState((before) => (before.key === key && before.asked <= before.pages.length ? { ...before, asked: before.pages.length + 1 } : before)),
  }
}
