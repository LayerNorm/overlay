/**
 * What a transcript needs to page itself, shared by the native lists and the personal chat's web view. Its items are
 * messages in rooms and agent threads, and turns in personal chats.
 */
export type TranscriptPaging = {
  hasOlder: boolean
  loadingOlder: boolean
  /** The last item before an unloaded part of the thread, or null when everything loaded is joined up. */
  gapAfterId: string | null
  loadingGap: boolean
  /** Which pages each loaded item is on. A turn can be on two. */
  pagesOf: ReadonlyMap<string, readonly number[]>
}

export const NO_TRANSCRIPT_PAGING: TranscriptPaging = {
  hasOlder: false, loadingOlder: false, gapAfterId: null, loadingGap: false, pagesOf: new Map(),
}

export function transcriptPaging<Message>(view: Omit<TranscriptPaging, 'gapAfterId' | 'pagesOf'> & {
  gap: boolean
  liveCount: number
  rows: readonly { message: Message; pageId: number }[]
}, idOf: (message: Message) => string): TranscriptPaging {
  const pagesOf = new Map<string, number[]>()
  for (const { message, pageId } of view.rows) {
    const pages = pagesOf.get(idOf(message))
    if (!pages) pagesOf.set(idOf(message), [pageId])
    else if (!pages.includes(pageId)) pages.push(pageId)
  }
  const beforeGap = view.gap ? view.rows[view.liveCount] : undefined
  return {
    hasOlder: view.hasOlder, loadingOlder: view.loadingOlder, loadingGap: view.loadingGap, pagesOf,
    gapAfterId: beforeGap ? idOf(beforeGap.message) : null,
  }
}

/**
 * How far past the screen to load and keep, in screens, so both follow the size of the screen and the height of its
 * rows. Pages are kept for twice as far as they load, so moving back and forth never reloads the same page. These
 * match the web app.
 */
export const LOAD_AHEAD_SCREENS = 1.5
export const KEEP_SCREENS = 3

export type TranscriptPageRequest = {
  /** The items near the reader. Empty leaves the loaded pages as they are. */
  near: string[]
  load: 'older' | 'newer' | 'latest' | null
}

/** `rows` run from oldest to newest, measured from the same place as `screen`. */
export function requestNearReader(rows: readonly { id: string; top: number; bottom: number }[],
  screen: { top: number; height: number }, paging: Omit<TranscriptPaging, 'pagesOf'>): TranscriptPageRequest {
  if (!rows.length || screen.height <= 0) return { near: [], load: null }
  const bottom = screen.top + screen.height
  const gapIndex = paging.gapAfterId === null ? -1 : rows.findIndex(({ id }) => id === paging.gapAfterId)
  const gap = rows[gapIndex]?.bottom
  // Only one side of the gap counts as near: the one the reader is on.
  const aboveGap = gap !== undefined && screen.top + screen.height / 2 <= gap
  const near = rows.filter((row, index) => (gap === undefined || (index <= gapIndex) === aboveGap)
    && row.bottom >= screen.top - screen.height * KEEP_SCREENS && row.top <= bottom + screen.height * KEEP_SCREENS)
    .map(({ id }) => id)
  const ahead = screen.height * LOAD_AHEAD_SCREENS
  if (aboveGap && !paging.loadingGap && gap < bottom + ahead) return { near, load: 'newer' }
  const older = paging.hasOlder && !paging.loadingOlder && (gap === undefined || aboveGap)
    && screen.top - rows[0]!.top < ahead
  return { near, load: older ? 'older' : null }
}

export function applyPageRequest({ near, load }: TranscriptPageRequest, pagesOf: TranscriptPaging['pagesOf'], actions: {
  loadOlder: () => void
  loadNewer: () => void
  showLatest: () => void
  keepPages: (near: ReadonlySet<number>) => void
}): void {
  const pages = new Set<number>()
  for (const id of near) for (const page of pagesOf.get(id) ?? []) pages.add(page)
  if (pages.size) actions.keepPages(pages)
  if (load === 'older') actions.loadOlder()
  else if (load === 'newer') actions.loadNewer()
  else if (load === 'latest') actions.showLatest()
}

/** Stands in for a row's height until one has been measured: two lines of text and their padding. */
export const UNMEASURED_ROW_HEIGHT = 72

/** Where each row is. A row keeps its first guess until it is measured, so rows nobody sees never move. */
export function placeRows<Row extends { id: string }>(rows: readonly Row[], heights: Map<string, number>, top: number): (Row & { top: number; bottom: number })[] {
  const loaded = new Set(rows.map(({ id }) => id))
  for (const id of heights.keys()) if (!loaded.has(id)) heights.delete(id)
  let total = 0
  for (const height of heights.values()) total += height
  const guess = heights.size ? total / heights.size : UNMEASURED_ROW_HEIGHT
  let bottom = top
  return rows.map((row) => {
    const height = heights.get(row.id) ?? guess
    heights.set(row.id, height)
    const start = bottom
    bottom += height
    return { ...row, top: start, bottom }
  })
}

/** The rows to mount: as far past the screen as the next page loads, and any that must stay. */
export function rowsToMount(rows: readonly { id: string; top: number; bottom: number }[],
  screen: { top: number; height: number }, keep: ReadonlySet<string>): Set<string> {
  const ahead = screen.height * LOAD_AHEAD_SCREENS
  return new Set(rows.filter(({ id, top, bottom }) => keep.has(id)
    || (bottom >= screen.top - ahead && top <= screen.top + screen.height + ahead)).map(({ id }) => id))
}
