import { isStorageOmissionMarker } from '@overlay/chat-core'

/** One page of a reply's steps, oldest first. `earlier` is the `before` of the page above it, or null at the start. */
export type PublicTracePage = { parts: unknown[]; legacy: boolean; earlier: number | null }

/** Null when the reply has no stored trace. */
export async function readPublicTrace(response: Response): Promise<PublicTracePage | null> {
  if (response.status === 404) return null
  if (!response.ok || !response.body) throw new Error('Could not load the earlier steps.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parts: unknown[] = []
  const text: string[] = []
  let buffer = ''
  let previous = -1
  try {
    for (;;) {
      const chunk = await reader.read()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done })
      let end: number
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 1)
        if (!line.trim()) continue
        const record = JSON.parse(line)
        if (record.type === 'done') {
          if (typeof record.resultSummary === 'string' && record.resultSummary.trim()
            && !text.join('\n\n').includes(record.resultSummary)) {
            parts.push({ type: 'text', text: record.resultSummary })
          }
          return { parts, legacy: record.legacy === true, earlier: Number.isSafeInteger(record.earlier) ? record.earlier : null }
        }
        if (record.type !== 'step' || !Number.isSafeInteger(record.sequence) || record.sequence <= previous
          || !record.persistence || !Array.isArray(record.persistence.parts) || typeof record.persistence.content !== 'string') {
          throw new Error('Could not load the earlier steps.')
        }
        previous = record.sequence
        parts.push(...record.persistence.parts)
        text.push(...record.persistence.parts.flatMap((part: { type?: string; text?: string } | null) =>
          part?.type === 'text' && typeof part.text === 'string' ? [part.text] : []))
      }
      if (chunk.done) throw new Error('The connection ended before the steps finished loading.')
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function callId(part: unknown): string | undefined {
  const id = (part as { toolInvocation?: { toolCallId?: unknown } } | null)?.toolInvocation?.toolCallId
  return typeof id === 'string' && id ? id : undefined
}

function textOf(part: unknown): string | undefined {
  const { type, text } = (part ?? {}) as { type?: unknown; text?: unknown }
  return type === 'text' && typeof text === 'string' ? text.trim() : undefined
}

/** A saved reply's marker for steps left out when it was saved. */
export function isOmission(part: unknown): boolean {
  return isStorageOmissionMarker(part)
}

/**
 * Puts the steps loaded so far in place of the same steps in the saved reply. The trace loads newest first, so what it
 * doesn't cover yet is always at the start. `reachedSaved` means nothing saved is left above the loaded steps, so
 * anything still missing is earlier than all of it.
 */
export function mergeTrace(saved: readonly unknown[], loaded: readonly unknown[], complete: boolean):
{ parts: readonly unknown[]; reachedSaved: boolean } {
  if (complete && loaded.length) return { parts: loaded, reachedSaved: true }
  const savedCalls = new Map(saved.flatMap((part, index) => {
    const id = callId(part)
    return id ? [[id, index] as const] : []
  }))
  const firstLoaded = loaded.findIndex(part => callId(part) !== undefined)
  // Text alone can't be matched reliably, so wait for a page with a tool call, or for the whole trace.
  if (firstLoaded < 0 || savedCalls.size === 0) return { parts: saved, reachedSaved: false }
  const meets = savedCalls.get(callId(loaded[firstLoaded])!)
  if (meets === undefined) {
    const overlaps = loaded.some((part) => { const id = callId(part); return id !== undefined && savedCalls.has(id) })
    return overlaps ? { parts: loaded, reachedSaved: true } : { parts: saved, reachedSaved: false }
  }
  // The text just before that call is in both copies; keep the loaded one, which is never cut.
  const loadedText = new Set(loaded.slice(0, firstLoaded).map(textOf))
  const above = saved.slice(0, meets)
  while (above.length && textOf(above.at(-1)) !== undefined && !isOmission(above.at(-1))
    && loadedText.has(textOf(above.at(-1)))) above.pop()
  const reachedSaved = above.every(isOmission)
  return { parts: reachedSaved ? loaded : [...above, ...loaded], reachedSaved }
}

/**
 * A reply still running: the stored steps loaded so far, then every newer part of the live reply. `stale` means the
 * live reply has moved past everything loaded (its oldest parts were left out meanwhile), so the steps load again.
 */
export function mergeLiveTrace(saved: readonly unknown[], loaded: readonly unknown[], complete: boolean):
{ parts: readonly unknown[]; reachedSaved: boolean; stale: boolean } {
  const loadedCalls = new Set(loaded.flatMap(part => callId(part) ?? []))
  const lastShared = saved.findLastIndex((part) => { const id = callId(part); return id !== undefined && loadedCalls.has(id) })
  if (lastShared < 0) {
    const tail = saved.filter(part => !isOmission(part))
    const firstText = textOf(tail[0])
    if (complete && firstText && !tail.some(callId)) {
      const match = loaded.findLastIndex(part => textOf(part) === firstText)
      if (match >= 0) return { parts: [...loaded.slice(0, match), ...tail], reachedSaved: true, stale: false }
    }
    return { parts: saved, reachedSaved: false, stale: loadedCalls.size > 0 && saved.some(isOmission) }
  }
  const base = mergeTrace(saved.slice(0, lastShared + 1), loaded, complete)
  // Text after the last loaded call is in both copies; keep the loaded one.
  const lastLoadedCall = loaded.findLastIndex(part => callId(part) !== undefined)
  const loadedTail = new Set(loaded.slice(lastLoadedCall + 1).map(textOf).filter(text => text !== undefined))
  let start = lastShared + 1
  while (start < saved.length && (loadedTail.has(textOf(saved[start]) ?? '\u0000')
    || (saved[start] as { type?: unknown } | null)?.type === 'step-start')) start++
  return { parts: [...base.parts, ...saved.slice(start)], reachedSaved: base.reachedSaved, stale: false }
}
