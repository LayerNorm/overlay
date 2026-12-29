import type { UIMessage } from 'ai'
import { CHAT_MESSAGES_KEPT, CHAT_MESSAGES_MAX } from '@/shared/chat/transcript-limits'

/**
 * The part of a private thread the page holds. `useChat` has the newest messages (the tail), which always end with the
 * thread's last one, so the live reply or a reply waiting for approval is never unloaded. The pages here come before
 * the tail, oldest first. After scrolling far up, messages between the last page and the tail are unloaded too.
 */
export type ThreadWindow = {
  pages: UIMessage[][]
  /** The id to ask for messages before, or null at the thread's start. */
  older: string | null
  /** The last loaded message before the unloaded ones, or null when the pages reach the tail. */
  gapAfter: string | null
}

type MessagePage = { messages: UIMessage[]; older?: string | null; newer?: string | null }

export function openWindow(page: Pick<MessagePage, 'older'>): ThreadWindow {
  return { pages: [], older: page.older ?? null, gapAfter: null }
}

export function addOlder(view: ThreadWindow, page: MessagePage): ThreadWindow {
  return { ...view, pages: page.messages.length ? [page.messages, ...view.pages] : view.pages, older: page.older ?? null }
}

/** The page around one message in place of the other pages. Without unloaded messages after it, it joins the tail. */
export function openAround(page: MessagePage, tail: readonly UIMessage[]): ThreadWindow {
  return addNewer({ pages: [], older: page.older ?? null, gapAfter: null }, page, tail)
}

/** Adds messages after the gap, until they reach the tail. */
export function addNewer(view: ThreadWindow, page: MessagePage, tail: readonly UIMessage[]): ThreadWindow {
  const reached = page.messages.findIndex(message => message.id === tail[0]?.id)
  const messages = reached < 0 ? page.messages : page.messages.slice(0, reached)
  return {
    ...view,
    pages: messages.length ? [...view.pages, messages] : view.pages,
    gapAfter: reached >= 0 || !page.newer ? null : page.newer,
  }
}

/** Keeps pages `first` up to but not including `end`, and remembers where the unloaded ones were. */
export function keepPages(view: ThreadWindow, first: number, end: number, tail: readonly UIMessage[]): ThreadWindow {
  if (first === 0 && end === view.pages.length) return view
  const pages = view.pages.slice(first, end)
  if (pages.length === 0) return onlyTail(view, tail)
  return {
    pages,
    older: first > 0 ? pages[0]![0]!.id : view.older,
    gapAfter: end < view.pages.length ? pages.at(-1)!.at(-1)!.id : view.gapAfter,
  }
}

/** Back to the newest messages. Everything before them is loaded again when the reader scrolls up. */
export function onlyTail(view: ThreadWindow, tail: readonly UIMessage[]): ThreadWindow {
  return view.pages.length ? { pages: [], older: tail[0]?.id ?? null, gapAfter: null } : view
}

/** Moves the tail's older messages into a page when it gets long. Past a gap they are unloaded instead. */
export function shortenTail(view: ThreadWindow, tail: UIMessage[]): { view: ThreadWindow; tail: UIMessage[] } {
  if (tail.length <= CHAT_MESSAGES_MAX) return { view, tail }
  const moved = tail.slice(0, -CHAT_MESSAGES_KEPT)
  return { view: view.gapAfter ? view : { ...view, pages: [...view.pages, moved] }, tail: tail.slice(-CHAT_MESSAGES_KEPT) }
}

/** Takes the latest page as saved on the computer, keeping everything already loaded before it. */
export function applyLatest(view: ThreadWindow, tail: UIMessage[], latest: MessagePage): { view: ThreadWindow; tail: UIMessage[] } {
  const ids = new Set(latest.messages.map(message => message.id))
  const overlap = tail.findIndex(message => ids.has(message.id))
  if (overlap >= 0) return { view: overlap === 0 && view.pages.length === 0 ? openWindow(latest) : view, tail: [...tail.slice(0, overlap), ...latest.messages] }
  if (!latest.older || tail.length === 0) return { view: openWindow(latest), tail: latest.messages }
  // More than a page is new, so what comes between is loaded as the reader scrolls down to it.
  return view.gapAfter
    ? { view, tail: latest.messages }
    : { view: { ...view, pages: [...view.pages, tail], gapAfter: tail.at(-1)!.id }, tail: latest.messages }
}

/** Takes deleted messages out of the loaded ones. What is asked for next starts from a message that is still there. */
export function withoutMessages(view: ThreadWindow, tail: UIMessage[], deleted: ReadonlySet<string>): { view: ThreadWindow; tail: UIMessage[] } {
  const kept = (messages: UIMessage[]) => messages.some(({ id }) => deleted.has(id)) ? messages.filter(({ id }) => !deleted.has(id)) : messages
  const nextTail = kept(tail)
  const pages = view.pages.map(kept).filter(page => page.length > 0)
  const first = pages[0]?.[0] ?? nextTail[0]
  const older = view.older !== null && deleted.has(view.older) ? first?.id ?? null : view.older
  // Without a page before the unloaded messages, they are simply the ones before the tail.
  if (view.gapAfter && pages.length === 0) return { view: { pages, older: nextTail[0]?.id ?? null, gapAfter: null }, tail: nextTail }
  const gapAfter = view.gapAfter !== null && deleted.has(view.gapAfter) ? pages.at(-1)!.at(-1)!.id : view.gapAfter
  return { view: { pages, older, gapAfter }, tail: nextTail }
}

/** The loaded messages before the tail. A message just moved between the two is listed once. */
export function pageMessages(view: ThreadWindow, tail: readonly UIMessage[]): UIMessage[] {
  const inTail = new Set(tail.map(message => message.id))
  return view.pages.flat().filter(message => !inTail.has(message.id))
}
