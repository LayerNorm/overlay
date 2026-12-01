/**
 * Every limit on loading and showing a thread lives here, with its reason. Each one limits a single operation, never
 * how long a thread can be: whatever doesn't fit one page is on the next.
 */

/** Streamed text reaches React at most about 15 times a second. Faster isn't readable, and re-rendering on every
 * chunk can pass React's limit on updates in a row (error 185). Every chunk is still kept. */
export const STREAM_RENDER_THROTTLE_MS = 66
