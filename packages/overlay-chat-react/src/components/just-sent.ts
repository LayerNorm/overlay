/** The next message bubble to appear is the one just sent, so it rises from the composer. Set on send, taken once. */
let sentAt = 0
const FRESH_MS = 2000

export function markMessageSent(): void {
  sentAt = Date.now()
}

export function takeMessageSent(): boolean {
  const fresh = Date.now() - sentAt < FRESH_MS
  sentAt = 0
  return fresh
}
