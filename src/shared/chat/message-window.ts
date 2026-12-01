import {
  comparePositions, samePosition,
  type MessagePage, type MessagePageRange, type MessagePosition,
} from './message-position'

/**
 * The part of a thread that is loaded, as plain data.
 *
 * The newest page is always loaded, so live replies, Stop and unread counts work wherever the reader is. Pages the
 * reader scrolls to join it. When they go far from it, the pages in between are dropped, which leaves two separate
 * runs: the live one, and the one being read, with a gap between them that loads as they come back down. Opening a
 * linked message starts the same way.
 *
 * Each page covers fixed positions, so it can be dropped and read again. A page starts without its far edge, because
 * only its first result says where that is. The edge is set the first time new or longer messages would push the
 * page's last ones off it, which would otherwise leave a hole above it.
 */

export type LoadedMessage<Message> = { message: Message; position: MessagePosition }

export type WindowPage<Message> = {
  id: number
  range: MessagePageRange
  /** Newest first. Null until the first result. */
  rows: LoadedMessage<Message>[] | null
  /** This page holds the thread's first message. */
  reachesStart: boolean
  /** Both edges are set, so the page is read whole. */
  fixed: boolean
}

export type MessageWindow<Message> = {
  pageSize: number
  nextId: number
  /** Newest first. The first page is always the live end of the thread. */
  live: WindowPage<Message>[]
  /** Newest first, when the reader is somewhere that isn't joined to the live pages. */
  reading: WindowPage<Message>[] | null
}

const exclusive = (position: MessagePosition) => ({ createdAt: position.createdAt, insertedAt: position.insertedAt, inclusive: false })
const inclusive = (position: MessagePosition) => ({ createdAt: position.createdAt, insertedAt: position.insertedAt, inclusive: true })

function page<Message>(id: number, range: MessagePageRange): WindowPage<Message> {
  return { id, range, rows: null, reachesStart: false, fixed: false }
}

/** `firstLimit` is larger than a page when a remembered thread showed more than one. */
export function createMessageWindow<Message>(pageSize: number, firstLimit = pageSize): MessageWindow<Message> {
  return { pageSize, nextId: 1, live: [page(0, { direction: 'older', limit: firstLimit })], reading: null }
}

function newestOf<Message>(pages: WindowPage<Message>[]): MessagePosition | null {
  for (const { rows } of pages) if (rows?.length) return rows[0]!.position
  return null
}

function oldestOf<Message>(pages: WindowPage<Message>[]): MessagePosition | null {
  for (const { rows } of pages.toReversed()) if (rows?.length) return rows.at(-1)!.position
  return null
}

const isLoading = <Message>(pages: WindowPage<Message>[]) => pages.some(({ rows }) => rows === null)

export function windowPages<Message>(window: MessageWindow<Message>): WindowPage<Message>[] {
  return [...window.live, ...(window.reading ?? [])]
}

/** What the reader can ask for next. `gap` is the unloaded part between what they are reading and the live end. */
export function windowStatus<Message>(window: MessageWindow<Message>) {
  const oldest = window.reading ?? window.live
  const loadingFirst = window.live[0]!.rows === null
  return {
    loadingFirst,
    hasOlder: !loadingFirst && !oldest.at(-1)!.reachesStart,
    loadingOlder: !loadingFirst && oldest.at(-1)!.rows === null,
    gap: window.reading !== null,
    loadingGap: window.reading !== null && window.reading[0]!.rows === null,
  }
}

export function loadOlder<Message>(window: MessageWindow<Message>): MessageWindow<Message> {
  const pages = window.reading ?? window.live
  const oldest = oldestOf(pages)
  if (isLoading(pages) || pages.at(-1)!.reachesStart || !oldest) return window
  const next = [...pages, page<Message>(window.nextId, { direction: 'older', newest: exclusive(oldest), limit: window.pageSize })]
  return { ...window, nextId: window.nextId + 1, ...(window.reading ? { reading: next } : { live: next }) }
}

/** Loads the next page of the gap, from the reader's side of it. */
export function loadNewer<Message>(window: MessageWindow<Message>): MessageWindow<Message> {
  const { reading } = window
  if (!reading || isLoading(reading)) return window
  const from = newestOf(reading)
  if (!from) return { ...window, reading: null }
  const until = oldestOf(window.live)
  return { ...window, nextId: window.nextId + 1, reading: [
    page(window.nextId, { direction: 'newer', oldest: exclusive(from), ...(until ? { newest: exclusive(until) } : {}), limit: window.pageSize }),
    ...reading,
  ] }
}

/** Opens the page around one message. Nothing changes if it is already loaded. */
export function openAround<Message>(window: MessageWindow<Message>, position: MessagePosition): MessageWindow<Message> {
  if (windowPages(window).some(({ rows }) => rows?.some(row => samePosition(row.position, position)))) return window
  const until = oldestOf(window.live)
  return { ...window, nextId: window.nextId + 2, reading: [
    page(window.nextId, { direction: 'newer', oldest: exclusive(position), ...(until ? { newest: exclusive(until) } : {}), limit: window.pageSize }),
    page(window.nextId + 1, { direction: 'older', newest: inclusive(position), limit: window.pageSize }),
  ] }
}

/** Back to the live end. Whatever was being read elsewhere is dropped. */
export function showLatest<Message>(window: MessageWindow<Message>): MessageWindow<Message> {
  return window.reading ? { ...window, reading: null } : window
}

/**
 * Drops every page outside the ones near the reader, except the live end. Pages still loading are kept, so a page
 * that was just asked for is never dropped before it arrives.
 */
export function keepPages<Message>(window: MessageWindow<Message>, near: ReadonlySet<number>): MessageWindow<Message> {
  const all = windowPages(window)
  const first = all.findIndex(({ id }) => near.has(id))
  if (first < 0) return window
  let newest = first
  let oldest = all.findLastIndex(({ id }) => near.has(id))
  const split = window.live.length
  // A page being loaded sits at an end of one run, beside what the reader is near.
  while (newest > 0 && newest !== split && all[newest - 1]!.rows === null) newest -= 1
  while (oldest < all.length - 1 && oldest !== split - 1 && all[oldest + 1]!.rows === null) oldest += 1

  // The live end is the first page, and any after it up to one with messages, since the first one's can be deleted.
  const liveEnd = Math.max(0, window.live.findIndex(({ rows }) => rows?.length))
  if (newest < split && oldest < split) {
    // Reading within the live run. Without its first pages, the rest becomes a separate run.
    const apart = newest > liveEnd + 1
    const live = window.live.slice(0, apart ? liveEnd + 1 : Math.max(oldest, liveEnd) + 1)
    const reading = apart ? window.live.slice(newest, oldest + 1) : null
    return live.length === window.live.length && reading === null && window.reading === null ? window : { ...window, live, reading }
  }
  if (newest >= split) {
    const reading = all.slice(newest, oldest + 1)
    return window.live.length === liveEnd + 1 && reading.length === window.reading!.length ? window
      : { ...window, live: window.live.slice(0, liveEnd + 1), reading }
  }
  // Both sides of the gap are near, so the reader is crossing it. Keep both.
  const reading = all.slice(split, oldest + 1)
  return reading.length === window.reading!.length ? window : { ...window, reading }
}

function zip<Message>(result: MessagePage<Message>): LoadedMessage<Message>[] {
  return result.messages.map((message, index) => ({ message, position: result.positions[index]! }))
}

/** A page's new result, as the page or the two pages that replace it. */
function applyResult<Message>(window: MessageWindow<Message>, current: WindowPage<Message>, result: MessagePage<Message>, nextId: number):
WindowPage<Message>[] {
  const rows = zip(result)
  const { range } = current
  const oldest = rows.at(-1)?.position
  if (current.fixed) {
    if (result.complete || !oldest) return [{ ...current, rows }]
    // The page outgrew one read. Rows past the cut stay on screen until the second half's own result arrives.
    const splitAt = rows[Math.max(0, Math.ceil(rows.length / 2) - 1)]!.position
    const past = (current.rows ?? []).filter(row => comparePositions(row.position, oldest) < 0)
    const all = [...rows, ...past]
    return [
      { ...current, range: { ...range, oldest: inclusive(splitAt) }, reachesStart: false,
        rows: all.filter(row => comparePositions(row.position, splitAt) >= 0) },
      { ...current, id: nextId, range: { ...range, newest: exclusive(splitAt) },
        rows: all.filter(row => comparePositions(row.position, splitAt) < 0) },
    ]
  }
  const limit = window.pageSize * 2
  if (range.direction === 'newer') {
    const last = current.rows?.[0]?.position
    if (!last || result.complete || (rows[0] && comparePositions(rows[0].position, last) >= 0)) return [{ ...current, rows }]
    const past = current.rows!.filter(row => !rows[0] || comparePositions(row.position, rows[0].position) > 0)
    return [{ ...current, fixed: true, range: { direction: 'older', newest: inclusive(last), oldest: range.oldest, limit }, rows: [...past, ...rows] }]
  }
  const last = current.rows?.at(-1)?.position
  if (!last || result.complete || (oldest && comparePositions(oldest, last) <= 0)) {
    return [{ ...current, rows, reachesStart: result.complete }]
  }
  const past = current.rows!.filter(row => !oldest || comparePositions(row.position, oldest) < 0)
  return [{ ...current, fixed: true, range: { ...range, oldest: inclusive(last), limit }, rows: [...rows, ...past] }]
}

/**
 * Ends each page where its neighbour begins. A page without its far edge takes in its neighbour's messages when some
 * of its own are deleted.
 */
function trimOverlaps<Message>(pages: WindowPage<Message>[]): WindowPage<Message>[] {
  return pages.map((current, index) => {
    const above = pages[index - 1]?.range.oldest
    const next = pages[index + 1]?.range
    // A page that reads towards the live end is bounded by the far side of the gap, not by this page.
    const below = next?.direction === 'older' ? next.newest : undefined
    const rows = current.rows?.filter(({ position }) => {
      const fromAbove = above ? comparePositions(position, above) : -1
      const fromBelow = below ? comparePositions(position, below) : 1
      return (fromAbove < 0 || (fromAbove === 0 && !above!.inclusive)) && (fromBelow > 0 || (fromBelow === 0 && !below!.inclusive))
    }) ?? null
    const reachesStart = current.reachesStart && index === pages.length - 1
    if (rows?.length === current.rows?.length && reachesStart === current.reachesStart) return current
    return { ...current, rows, reachesStart }
  })
}

/** Joins what is being read to the live pages once nothing is left between them. */
function closeGap<Message>(window: MessageWindow<Message>, results: ReadonlyMap<number, MessagePage<Message>>): MessageWindow<Message> {
  const { live, reading } = window
  if (!reading || isLoading(live) || reading[0]!.rows === null) return window
  const liveOldest = oldestOf(live)
  const readingNewest = newestOf(reading)
  if (!readingNewest) return { ...window, reading: null }
  // Nothing at the live end yet. An empty thread has nothing left to keep apart; otherwise it is being read again.
  if (!liveOldest) return live.at(-1)!.reachesStart ? { ...window, reading: null } : window
  const top = reading[0]!
  const reachedLive = top.range.direction === 'newer' && results.get(top.id)?.complete === true
    && (!top.range.newest || samePosition(top.range.newest, liveOldest))
  if (!reachedLive && comparePositions(readingNewest, liveOldest) < 0) return window
  // The live pages own everything from their oldest message on, so the first page below them ends just before it.
  const below = reading.flatMap((entry): WindowPage<Message>[] => {
    const rows = entry.rows?.filter(row => comparePositions(row.position, liveOldest) < 0) ?? null
    return rows?.length === 0 && !entry.reachesStart ? [] : [{ ...entry, rows }]
  })
  const joined = below.map((entry, index): WindowPage<Message> => index > 0 ? entry : {
    ...entry, fixed: entry.range.oldest !== undefined,
    range: { direction: 'older', newest: exclusive(liveOldest), oldest: entry.range.oldest, limit: window.pageSize * 2 },
  })
  return { ...window, live: [...live, ...joined], reading: null }
}

/**
 * Applies the latest result of every page that has one. Returns the same object when nothing changed, so it is safe to
 * call while rendering. `applied` remembers which results are already in, by page.
 */
export function applyResults<Message>(window: MessageWindow<Message>, results: ReadonlyMap<number, MessagePage<Message>>,
  applied: ReadonlyMap<number, MessagePage<Message>>): MessageWindow<Message> {
  let { nextId } = window
  let changed = false
  const apply = (pages: WindowPage<Message>[]) => pages.flatMap((current) => {
    const result = results.get(current.id)
    if (!result || applied.get(current.id) === result) return [current]
    changed = true
    const next = applyResult(window, current, result, nextId)
    if (next.length > 1) nextId += 1
    return next
  })
  let live = trimOverlaps(apply(window.live))
  const reading = window.reading && trimOverlaps(apply(window.reading))
  if (!changed) return window
  if (!live.at(-1)!.reachesStart && live.every(({ rows }) => rows?.length === 0)) {
    // Every message at the live end was deleted, and its set edge hides the ones before it. Start it again.
    live = [{ ...page<Message>(nextId, { direction: 'older', limit: window.pageSize }), rows: [] }]
    nextId += 1
  }
  return closeGap({ ...window, nextId, live, reading }, results)
}
