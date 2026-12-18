import { EventSourceParserStream } from 'eventsource-parser/stream'

export class CliError extends Error {}

// The server can replace a provisional snapshot with a persisted transcript step.
// Only commit the text at finish-step, or at terminal finish for a final snapshot.
export async function readTurn(response: Response, emit: (text: string) => void) {
  if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
    throw new CliError('Expected an Overlay event stream.')
  }
  const events = response.body
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream({ onError: 'terminate' }))
  const reader = events.getReader()
  let draft = ''
  const steps: string[] = []
  const receipts = new Set<string>()
  let runId = response.headers.get('x-overlay-harness-run-id') ?? undefined
  function commit() {
    if (draft) {
      steps.push(draft)
      emit(draft)
      draft = ''
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done || value.data === '[DONE]') break
      const event = JSON.parse(value.data)
      const accepted = event.messageMetadata?.harnessAccepted
      if (accepted) {
        if (typeof accepted.runId !== 'string' || !accepted.runId || (runId && runId !== accepted.runId)) {
          throw new CliError('Inconsistent harness run identity.')
        }
        runId = accepted.runId
      }
      switch (event.type) {
        case 'text-delta':
          if (typeof event.delta !== 'string') throw new CliError('Malformed text event.')
          draft += event.delta
          break
        case 'reset-step':
          draft = ''
          break
        case 'finish-step':
          commit()
          break
        case 'data-harness-transcript-step':
          if (typeof event.data?.receiptId === 'string') receipts.add(event.data.receiptId)
          break
        case 'abort':
        case 'error':
          throw new CliError('The harness reported a failure. Check the conversation status.')
        case 'finish':
          if (!runId || accepted?.status !== 'completed' || event.finishReason !== 'stop') {
            throw new CliError('No verified completion. Check the conversation status.')
          }
          commit()
          return {
            runId,
            status: 'completed',
            usage: accepted.usage,
            text: steps.join('\n'),
            receiptIds: [...receipts],
          }
      }
    }
    throw new CliError('Stream ended before completion. The run may still be active.')
  } finally {
    await reader.cancel().catch(() => {})
  }
}
