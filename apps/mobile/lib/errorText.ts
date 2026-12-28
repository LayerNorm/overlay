/** What to tell the person about a failure: the reason when it is written for people, else `fallback`. */
export function errorText(reason: unknown, fallback: string): string {
  const text = reason instanceof Error ? reason.message.trim() : ''
  if (/network request failed|aborted/i.test(text)) return 'The connection dropped. Check your internet and try again.'
  // Server internals ("[Request ID: …] Server Error"), error codes and stack traces help nobody here.
  if (!text || /\[(Request ID|CONVEX)|Server Error|Uncaught|\n\s+at /i.test(text) || /^[A-Z][A-Z0-9_]+$/.test(text)) return fallback
  return text
}
