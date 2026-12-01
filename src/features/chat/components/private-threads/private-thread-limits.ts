/**
 * Private threads' own limits on what the page keeps. They belong in `src/shared/chat/transcript-limits.ts` with the
 * others once that file is free to change. Each limits what is loaded, never how long a thread can be. The Agent Host
 * sets the page size: 30 messages or 1 MB.
 */

/** `useChat` copies its list on every update, so it keeps only the newest messages: one to two pages of 30. Older
 * ones move to the pages before them. */
export const CHAT_MESSAGES_KEPT = 30
export const CHAT_MESSAGES_MAX = 60

/** Loads the next page this many screens before its edge, so it is usually there when the reader is. */
export const LOAD_PAGE_WITHIN_SCREENS = 1.5
/** Unloads a page once all of it is this many screens away. More than the distance pages load at, so an unloaded page
 * doesn't load again at once; row heights decide how many pages that keeps. */
export const UNLOAD_PAGE_BEYOND_SCREENS = 5
