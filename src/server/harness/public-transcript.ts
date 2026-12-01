import 'server-only'

import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import type { HarnessTranscriptPersistence } from '@overlay/agent-runtime/harness-store'
import { compactToolPart } from '@/shared/chat/persist-assistant-turn'
import { HARNESS_CONTROL_TOOLS } from './context'
import { stripTextualToolCalls } from './textual-tool-calls'

export type PublicTranscriptPage = {
  resultSummary?: string | null
  steps: Array<{
    sequence: number
    persistence: HarnessTranscriptPersistence
    fullPersistenceUrl?: string | null
    fullPersistenceDigest?: string
  }>
  nextSequence: number | null
}

export async function readPublicTranscriptStep(step: PublicTranscriptPage['steps'][number], signal: AbortSignal) {
  if (!step.fullPersistenceDigest) return { persistence: step.persistence, legacy: true }
  if (!step.fullPersistenceUrl) throw new Error('Full transcript payload is unavailable.')
  const response = await fetch(step.fullPersistenceUrl, { signal, redirect: 'error', cache: 'no-store' })
  if (!response.ok) throw new Error('Full transcript payload could not be read.')
  const bytes = gunzipSync(Buffer.from(await response.arrayBuffer()), { maxOutputLength: 256 * 1024 * 1024 })
  if (createHash('sha256').update(bytes).digest('hex') !== step.fullPersistenceDigest) {
    throw new Error('Full transcript payload integrity check failed.')
  }
  const persistence = JSON.parse(bytes.toString('utf8')) as HarnessTranscriptPersistence
  if (typeof persistence.content !== 'string' || !Array.isArray(persistence.parts)) {
    throw new Error('Invalid full transcript payload.')
  }
  return { persistence, legacy: false }
}

/**
 * Rows show what a tool did, not its whole input and output, so a page carries all of a step's text but only the
 * short version of each tool value, with the details its row needs.
 */
function traceStepForDisplay(persistence: HarnessTranscriptPersistence): HarnessTranscriptPersistence {
  return { ...persistence, parts: persistence.parts.map(part => part.type === 'tool-invocation' ? compactToolPart(part) : part) }
}

/** Steps read from file storage at once: enough to hide the network wait, few enough to bound memory. */
const STEPS_READ_AT_ONCE = 4

/** Streams one page of steps, oldest first. `earlier` in the last record is the `before` of the page above it. */
export function createPublicTranscriptStream({ page, signal }: {
  page: PublicTranscriptPage
  signal: AbortSignal
}) {
  const encoder = new TextEncoder()
  const abort = new AbortController()
  const combinedSignal = AbortSignal.any([signal, abort.signal])
  async function* records() {
    const { steps, nextSequence } = page
    if (nextSequence !== null && nextSequence !== steps[0]?.sequence) throw new Error('Invalid transcript cursor.')
    let previous = -1
    let legacy = false
    for (let start = 0; start < steps.length; start += STEPS_READ_AT_ONCE) {
      combinedSignal.throwIfAborted()
      const batch = steps.slice(start, start + STEPS_READ_AT_ONCE)
      const values = await Promise.all(batch.map(step => readPublicTranscriptStep(step, combinedSignal)))
      for (const [index, value] of values.entries()) {
        const { sequence } = batch[index]!
        if (!Number.isSafeInteger(sequence) || sequence <= previous) throw new Error('Invalid transcript order.')
        legacy ||= value.legacy
        previous = sequence
        yield { type: 'step', sequence, persistence: traceStepForDisplay(value.persistence) }
      }
    }
    yield { type: 'done', legacy, earlier: nextSequence, resultSummary: stripTextualToolCalls(page.resultSummary ?? '', new Set(HARNESS_CONTROL_TOOLS)) }
  }
  const iterator = records()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next()
        if (next.done) controller.close()
        else controller.enqueue(encoder.encode(`${JSON.stringify(next.value)}\n`))
      } catch (_error) {
        if (!combinedSignal.aborted) {
          controller.enqueue(encoder.encode(`${JSON.stringify({ type: 'error', message: 'Could not load the complete trace.' })}\n`))
          controller.close()
        } else controller.error(new Error('Transcript request cancelled.'))
      }
    },
    cancel() { abort.abort() },
  })
}
