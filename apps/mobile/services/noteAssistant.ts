import * as Crypto from 'expo-crypto'
import { DEFAULT_MODEL_ID } from '../../../src/shared/ai/gateway/model-types'
import { isTerminalAgentRunStatus } from '../../../src/shared/agents/agent-run'
import { buildActStreamIdempotencyKey } from '../../../src/shared/api/act-idempotency'
import { stopConversation } from './aiService'
import { appXhrStreamSse } from './appApi'
import { readWholeChat } from './chatStorage'
import { api, mutateConvex } from './convexClient'
import { watchPersonalExecution } from './personalChatService'

const ENDED = 'The work on this note stopped. Try again.'

/** Resolves once the agent is done with this turn; rejects if it failed. */
function turnDone(workspaceId: string, conversationId: string, turnId: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let seen = false
    let over = false
    const watch: { stop?: () => void } = {}
    const end = (error?: Error) => {
      if (over) return
      over = true
      watch.stop?.()
      signal.removeEventListener('abort', aborted)
      if (error) reject(error)
      else resolve()
    }
    const aborted = () => end()
    signal.addEventListener('abort', aborted)
    watch.stop = watchPersonalExecution(workspaceId, conversationId, (run) => {
      if (!run) return
      if (run.turnId !== turnId) {
        // A later turn started, so this one is over.
        if (seen) end()
        return
      }
      seen = true
      if (isTerminalAgentRunStatus(run.status)) end(run.status === 'failed' ? new Error(ENDED) : undefined)
    }, () => end(new Error(ENDED)))
    if (over) watch.stop()
    if (signal.aborted) end()
  })
}

/**
 * Asks for changes to a note in the note's own chat, the same one the web uses. The agent saves its changes to the note
 * itself. Resolves with what it said once it is done, and stops it when `signal` aborts.
 */
export async function askForNoteChanges({ workspaceId, noteId, title, message, signal }: {
  workspaceId: string
  noteId: string
  title: string
  message: string
  signal: AbortSignal
}): Promise<string> {
  const conversationId = await mutateConvex(api.chat.personal.create, {
    workspaceId, clientId: `notebook:${noteId}`, title: title || 'Untitled', askModelIds: [DEFAULT_MODEL_ID], actModelId: DEFAULT_MODEL_ID, lastMode: 'act',
  })
  if (signal.aborted) return ''
  const stop = () => void stopConversation(conversationId, undefined, { workspaceId }).catch(() => undefined)
  signal.addEventListener('abort', stop, { once: true })
  try {
    const turnId = Crypto.randomUUID()
    // The request ends once the turn has been accepted. An error in it means it wasn't.
    for await (const chunk of appXhrStreamSse<{ type: string; errorText?: string }>('/api/v1/conversations/act', {
      method: 'POST', workspaceId, signal,
      headers: { 'Idempotency-Key': buildActStreamIdempotencyKey(turnId, 0) },
      json: {
        conversationId, turnId, mode: 'chat', modelId: DEFAULT_MODEL_ID, notebookNoteId: noteId, liveTransport: 'convex',
        messages: [{ id: turnId, role: 'user', parts: [{ type: 'text', text: message }] }],
      },
    })) if (chunk.type === 'error') throw new Error(chunk.errorText || ENDED)
    await turnDone(workspaceId, conversationId, turnId, signal)
    if (signal.aborted) return ''
    return (await readWholeChat(conversationId, workspaceId).catch(() => [])).findLast((said) => said.role === 'assistant')?.content ?? ''
  } catch (cause) {
    if (signal.aborted) return ''
    throw cause
  } finally {
    signal.removeEventListener('abort', stop)
  }
}
