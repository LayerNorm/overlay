/**
 * Every limit on loading and showing a thread lives here, with its reason. Each one limits a single operation, never
 * how long a thread can be: whatever doesn't fit one page is on the next.
 */

/** Streamed text reaches React at most about 15 times a second. Faster isn't readable, and re-rendering on every
 * chunk can pass React's limit on updates in a row (error 185). Every chunk is still kept. */
export const STREAM_RENDER_THROTTLE_MS = 66

/** Messages per page in AI chats, agent threads, automations and private threads (owner's choice). One AI reply can
 * hold a lot of text and many tool calls, so these pages are short. */
export const AI_THREAD_PAGE_MESSAGES = 30

/** Messages per page in channels, direct messages and their reply threads (owner's choice). These are mostly short. */
export const CHANNEL_PAGE_MESSAGES = 100

/** The most messages one read returns, whatever a client asks for. A page that already holds a full page is read
 * whole while it grows, up to twice its size, and is then split in two. */
export const MAX_PAGE_MESSAGES = CHANNEL_PAGE_MESSAGES * 2

/** A page also stops at this much stored text and data, because one AI reply can outweigh 100 short messages. It
 * takes about a second on a 4 Mbps connection. A single larger message still loads alone, so paging never stops. */
export const MAX_PAGE_BYTES = 512 * 1024

/** The most turns or messages the conversations API returns at once. Its response says whether there are more. */
export const MAX_API_PAGE_MESSAGES = 100

export function transcriptPageMessages(thread: 'ai' | 'channel'): number {
  return thread === 'ai' ? AI_THREAD_PAGE_MESSAGES : CHANNEL_PAGE_MESSAGES
}

// Private threads. The Agent Host sets their page size: 30 messages or 1 MB.

/** `useChat` copies its list on every update, so it keeps only the newest messages: one to two pages of 30. Older
 * ones move to the pages before them. */
export const CHAT_MESSAGES_KEPT = 30
export const CHAT_MESSAGES_MAX = 60

/** Loads the next page this many screens before its edge, so it is usually there when the reader is. */
export const LOAD_PAGE_WITHIN_SCREENS = 1.5
/** Unloads a page once all of it is this many screens away. More than the distance pages load at, so an unloaded page
 * doesn't load again at once; row heights decide how many pages that keeps. */
export const UNLOAD_PAGE_BEYOND_SCREENS = 5
