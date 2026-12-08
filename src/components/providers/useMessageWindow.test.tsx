import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { ConvexProvider, type ConvexReactClient } from 'convex/react'
import { anyApi, getFunctionName, type FunctionReference } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { MessagePage, MessagePageRange } from '@/shared/chat/message-position'
import { useMessageWindow } from './useMessageWindow'

type Message = { id: string }
type Args = { threadId: string } & MessagePageRange
type PageQuery = FunctionReference<'query', 'public', Args, MessagePage<Message>>

/** 100 messages, behind the parts of Convex's client that its own `useQueries` uses. */
function server() {
  const pages = new Map<string, MessagePage<Message>>()
  const watched: { name: string; args: Args }[] = []
  const answer = (args: Args): MessagePage<Message> => {
    const key = JSON.stringify(args)
    if (!pages.has(key)) {
      const all = Array.from({ length: 100 }, (_, index) => 100 - index).filter(n => !args.newest || n < args.newest.createdAt)
      const page = all.slice(0, args.limit)
      pages.set(key, {
        messages: page.map(n => ({ id: `m${n}` })),
        positions: page.map(n => ({ createdAt: n, insertedAt: n })),
        complete: page.length === all.length,
      })
    }
    return pages.get(key)!
  }
  const client = {
    watchQuery: (query: PageQuery, args: Args) => {
      watched.push({ name: getFunctionName(query), args })
      return { onUpdate: () => () => undefined, localQueryResult: () => answer(args), localQueryLogs: () => undefined, journal: () => undefined }
    },
  }
  return { client: client as unknown as ConvexReactClient, watched }
}

const ARGS = { threadId: 't' }
type View = ReturnType<typeof useMessageWindow<PageQuery>>
function Thread({ open, onRender }: { open: boolean; onRender: (view: View) => void }) {
  // As in the app, read from the API on every render. Each read makes a new reference.
  onRender(useMessageWindow<PageQuery>({ query: anyApi.rooms!.page as PageQuery, args: open ? ARGS : null, threadKey: 't', pageSize: 30 }))
  return null
}

beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true) })
afterEach(() => vi.unstubAllGlobals())

test('a new API reference on every render neither renders forever nor reads a page again', () => {
  expect(anyApi.rooms!.page).not.toBe(anyApi.rooms!.page)
  const { client, watched } = server()
  const onRender = vi.fn<(view: View) => void>()
  const latest = () => onRender.mock.lastCall![0]
  const view = (open: boolean) => <ConvexProvider client={client}><Thread open={open} onRender={onRender} /></ConvexProvider>
  let root!: ReactTestRenderer
  act(() => { root = create(view(false)) })
  expect(latest().loadingFirst).toBe(true)
  expect(watched).toEqual([])

  act(() => root.update(view(true)))
  expect(latest().rows.map(row => row.message.id)).toEqual(Array.from({ length: 30 }, (_, index) => `m${100 - index}`))
  expect(new Set(watched.map(({ name }) => name))).toEqual(new Set(['rooms:page']))

  act(() => latest().loadOlder())
  expect(latest().rows).toHaveLength(60)
  const reads = watched.length
  for (let again = 0; again < 3; again++) act(() => root.update(view(true)))
  expect(watched).toHaveLength(reads)
  expect(onRender.mock.calls.length).toBeLessThan(30)
  act(() => root.unmount())
})
