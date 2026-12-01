import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server'
import { samePosition, type MessagePage, type MessagePageRange, type MessagePosition } from '../../../src/shared/chat/message-position'
import {
  applyResults, createMessageWindow, keepPages, loadNewer, loadOlder, openAround, showLatest, windowPages, windowStatus,
  type MessageWindow,
} from '../../../src/shared/chat/message-window'
import type { ActivePublicStreamSnapshot } from '../../../src/shared/chat/public-stream-projection'
import { getMobileConvexClient, subscribeConvex } from './convexClient'

type Query = FunctionReference<'query'>
export type MessageOf<PageQuery extends Query> = FunctionReturnType<PageQuery> extends MessagePage<infer Message> ? Message : never

/** The most replies `activePublicStreams` accepts at once. The newest come first, so the live one is always in it. */
const MAX_LIVE_REPLIES = 50

export type MessageWindowView<Message> = ReturnType<typeof windowStatus> & {
  /** Newest first: the live end, then whatever is being read beyond the gap. */
  rows: { message: Message; pageId: number }[]
  /** How many of `rows` come before the gap. */
  liveCount: number
  /** Live text for the loaded replies that are still being written. */
  streams: ActivePublicStreamSnapshot[]
  /** A page could not be read, so nothing is shown until one can. */
  failed: boolean
}

export type MessageWindowActions = {
  loadOlder: () => void
  loadNewer: () => void
  showLatest: () => void
  /** Drops every page but these and the newest one. */
  keepPages: (near: ReadonlySet<number>) => void
}
export type MessageWindowHandle = MessageWindowActions & {
  openAround: (position: MessagePosition) => void
  stop: () => void
}

/**
 * A live, movable part of one thread; `message-window.ts` has the rules. Each loaded page is one subscription, which
 * ends when its page is dropped or its edges change. A page whose edges changed keeps its old rows until it answers.
 *
 * It belongs to one thread and one signed-in client, so start a new one for another account, workspace or thread.
 * After `stop`, or once the client changes, nothing more is read or reported. If any page can't be read, every row is
 * cleared, because access may be gone. The newest page stays subscribed, so the thread comes back if access does.
 */
export function watchMessageWindow<PageQuery extends Query, StreamQuery extends Query>({ query, args, pageSize, replies, onChange, onError }: {
  query: PageQuery
  args: Omit<FunctionArgs<PageQuery>, keyof MessagePageRange>
  pageSize: number
  /**
   * Where live text comes from. Its `args` are separate, because Convex refuses arguments a query doesn't take.
   * `generatingId` gives a message's id while it is being written.
   */
  replies: { query: StreamQuery; args: Omit<FunctionArgs<StreamQuery>, 'messageIds'>; generatingId: (message: MessageOf<PageQuery>) => string | null }
  onChange: (view: MessageWindowView<MessageOf<PageQuery>>) => void
  onError?: (error: unknown) => void
}): MessageWindowHandle {
  type Message = MessageOf<PageQuery>
  const client = getMobileConvexClient()
  const pages = new Map<number, { key: string; stop: () => void }>()
  const results = new Map<number, MessagePage<Message>>()
  let applied: ReadonlyMap<number, MessagePage<Message>> = new Map()
  let window: MessageWindow<Message> = createMessageWindow(pageSize)
  let streams: ActivePublicStreamSnapshot[] = []
  let streamKey = ''
  let stopStreams: (() => void) | undefined
  let shown: { window: MessageWindow<Message>; streams: ActivePublicStreamSnapshot[]; failed: boolean } | undefined
  let stopped = false
  let failed = false
  /** A linked message the reader hasn't reached yet. */
  let opening: MessagePosition | null = null
  let syncing = false
  let resync = false

  const rowsOf = (from: MessageWindow<Message>['live']) =>
    from.flatMap(({ id, rows }) => (rows ?? []).map(({ message }) => ({ message, pageId: id })))

  const emit = () => {
    if (stopped || (shown?.window === window && shown.streams === streams && shown.failed === failed)) return
    shown = { window, streams, failed }
    const live = rowsOf(window.live)
    onChange({
      ...windowStatus(window), streams, failed,
      rows: window.reading ? [...live, ...rowsOf(window.reading)] : live, liveCount: live.length,
    })
  }

  const unsubscribe = () => {
    for (const page of pages.values()) page.stop()
    pages.clear()
    stopStreams?.()
    stopStreams = undefined
    streamKey = ''
  }

  const clear = () => {
    results.clear()
    applied = new Map()
    window = createMessageWindow(pageSize)
    opening = null
    if (streams.length) streams = []
  }

  const fail = (error: unknown) => {
    // Keep the newest page's own subscription if it is what failed again, so a repeated error can't loop.
    if (!failed) unsubscribe()
    failed = true
    clear()
    sync()
    onError?.(error)
  }

  /** Makes the subscriptions match the loaded pages. Returns whether any changed. */
  const subscribePages = (): boolean => {
    const planned = window
    const wanted = new Map(windowPages(planned).map(({ id, range }) => [id, { range, key: JSON.stringify(range) }]))
    let changed = false
    for (const [id, page] of pages) {
      if (wanted.get(id)?.key === page.key) continue
      page.stop()
      pages.delete(id)
      results.delete(id)
      changed = true
    }
    for (const [id, { range, key }] of wanted) {
      if (pages.has(id)) continue
      changed = true
      const page = { key, stop: () => {} }
      pages.set(id, page)
      const current = () => !stopped && pages.get(id) === page
      // A cached result or error arrives before this returns.
      const stop = subscribeConvex(query, { ...args, ...range } as FunctionArgs<PageQuery>, (result) => {
        if (!current() || results.get(id) === result) return
        failed = false
        results.set(id, result as MessagePage<Message>)
        sync()
      }, (error) => { if (current()) fail(error) })
      if (current()) page.stop = stop
      else stop()
      if (window !== planned) return true
    }
    return changed
  }

  const subscribeStreams = () => {
    const messageIds = rowsOf(windowPages(window)).map(({ message }) => replies.generatingId(message))
      .filter(id => id !== null).slice(0, MAX_LIVE_REPLIES)
    const key = messageIds.join(',')
    if (key === streamKey) return
    streamKey = key
    stopStreams?.()
    stopStreams = undefined
    // Replies still being written keep their text while the new subscription answers.
    if (streams.length) streams = streams.filter(({ assistantMessageId }) => messageIds.includes(assistantMessageId))
    if (!messageIds.length) return
    stopStreams = subscribeConvex(replies.query, { ...replies.args, messageIds } as FunctionArgs<StreamQuery>, (result) => {
      if (stopped || streamKey !== key) return
      streams = result as ActivePublicStreamSnapshot[]
      if (!syncing) emit()
    })
  }

  const isCurrentClient = () => {
    try { return getMobileConvexClient() === client } catch { return false }
  }

  function sync() {
    if (stopped) return
    if (syncing) { resync = true; return }
    if (!isCurrentClient()) {
      unsubscribe()
      clear()
      failed = true
      emit()
      stopped = true
      return
    }
    syncing = true
    try {
      do {
        resync = false
        const latest = new Map(results)
        window = applyResults(window, latest, applied)
        applied = latest
        if (subscribePages()) resync = true
      } while (resync && !stopped)
      subscribeStreams()
    } finally {
      syncing = false
    }
    emit()
  }

  const update = (change: (current: MessageWindow<Message>) => MessageWindow<Message>) => {
    const next = stopped ? window : change(window)
    if (next === window) return
    window = next
    sync()
  }

  const loadMore = (change: typeof loadOlder) => update((current) => {
    const next = change(current)
    // The reader went somewhere else instead.
    if (next !== current && !windowPages(current).some(({ rows }) => rows === null)) opening = null
    return next
  })

  sync()
  return {
    loadOlder: () => loadMore(loadOlder),
    loadNewer: () => loadMore(loadNewer),
    showLatest: () => { opening = null; update(showLatest) },
    openAround: position => update((current) => {
      const next = openAround(current, position)
      if (next !== current) opening = position
      return next
    }),
    keepPages: near => update((current) => {
      if (opening) {
        // Until the reader gets there, they are still near the pages they came from, which would drop the message.
        // Its pages can already have joined the live ones, so look for the message itself.
        const pages = windowPages(current)
        const target = pages.find(({ rows }) => rows?.some(({ position }) => samePosition(position, opening)))
        if (target ? !near.has(target.id) : pages.some(({ rows }) => rows === null)) return current
        opening = null
      }
      return keepPages(current, near)
    }),
    stop: () => { unsubscribe(); stopped = true },
  }
}
