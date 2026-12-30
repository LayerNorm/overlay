import type { ReasoningLevel } from '@overlay/chat-core'
import type { ChatToolRequestId } from '../../../src/shared/chat/tool-requests'
import { createStepText } from '../lib/stepText'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { appRequest, appXhrStreamSse, getRequestWorkspaceId, OverlayApiError } from './appApi'
import type { ChatModel } from './chatTypes'
import { AUTH_BASE_URL } from './appConfig'
import { getAppBootstrap } from './bootstrapService'
import { sortChatModels } from '../lib/chatModels'
import { submitPersonalTurn, type PersonalTurn } from './personalChatService'
import { convexWorkspaceId } from './convexClient'
import { buildActStreamIdempotencyKey } from '../../../src/shared/api/act-idempotency'

const LAST_SELECTED_MODEL_KEY = 'overlay-last-selected-model-id'

function lastSelectedModelKey(workspaceId?: string): string {
  return workspaceId ? `${LAST_SELECTED_MODEL_KEY}:${workspaceId}` : LAST_SELECTED_MODEL_KEY
}

export async function getLastSelectedModelId(workspaceId?: string): Promise<string | null> {
  return AsyncStorage.getItem(lastSelectedModelKey(workspaceId))
}

export async function setLastSelectedModelId(modelId: string, workspaceId?: string): Promise<void> {
  await AsyncStorage.setItem(lastSelectedModelKey(workspaceId), modelId)
}

interface ChatMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
  photos?: string[]
  replyToTurnId?: string
  replySnippet?: string
}

export interface StreamChunk {
  type:
    | 'text'
    | 'reasoning'
    | 'tool'
    | 'file'
    | 'start'
    | 'finish'
    | 'reset'
    | 'error'
    | 'done'
  content: string
  /** On a reset: how much of the latest text and reasoning to take back. */
  removed?: { text: number; reasoning: number }
  /** On an error: what to tell the person, when they can act on it. */
  reason?: string
  needsPlan?: boolean
  id?: string
  toolCallId?: string
  toolName?: string
  state?: string
  input?: unknown
  output?: unknown
  url?: string
  mediaType?: string
  metadata?: unknown
}

export interface IndexedAttachment {
  name: string
  fileIds: string[]
}

interface ChatStreamOptions {
  workspaceId?: string
  signal?: AbortSignal
  conversationId?: string
  /** Client-side draft id sent for first-turn persistence (web `conversationClientId`). */
  conversationClientId?: string
  turnId?: string
  variantIndex?: number
  indexedFileNames?: string[]
  indexedAttachments?: IndexedAttachment[]
  /** Ephemeral turn — server streams but does not persist the conversation. */
  temporaryChat?: boolean
  /** 'chat' = normal; 'automate' runs the automation-capable path. */
  requestMode?: 'chat' | 'automate'
  requestedToolIds?: ChatToolRequestId[]
  memoryEnabled?: boolean
  /** How hard the model thinks, when the person chose. */
  reasoning?: ReasoningLevel
  mentions?: Array<{ type: string; id: string; name: string; fileIds?: string[] }>
  replyContextForModel?: string
  /** Answers a saved question again: nothing is submitted, and `variantIndex` names the new reply. */
  again?: boolean
}

type UiMessageChunk =
  | { type: 'start-step' | 'reset-step' | 'finish-step' }
  | { type: 'text-delta'; delta: string; id?: string }
  | { type: 'reasoning-delta'; delta: string; id?: string }
  | {
      type: 'tool-input-available'
      toolCallId?: string
      toolName: string
      input?: unknown
    }
  | {
      type: 'tool-output-available'
      toolCallId?: string
      toolName?: string
      output?: unknown
    }
  | {
      type: 'tool-output-error'
      toolCallId?: string
      toolName?: string
      errorText: string
    }
  | { type: 'file'; url: string; mediaType?: string }
  | { type: 'start'; messageMetadata?: unknown }
  | { type: 'finish'; messageMetadata?: unknown }
  | { type: 'error'; errorText: string }

export const DEFAULT_CHAT_MODEL_ID = 'claude-sonnet-4-6'

export async function getAvailableModels(): Promise<ChatModel[]> {
  return sortChatModels((await getAppBootstrap()).chatModels)
}

export async function getModelById(modelId: string): Promise<ChatModel | undefined> {
  const models = await getAvailableModels()
  return models.find((model) => model.id === modelId)
}

function photoParts(photos: string[] | undefined) {
  return (photos ?? []).map((url) => ({ type: 'file' as const, url, mediaType: url.match(/^data:([^;]+);/)?.[1] ?? 'image/jpeg' }))
}

function toUiMessages(messages: ChatMessage[]) {
  return messages.map((message) => ({
    role: message.role,
    parts: [
      ...photoParts(message.photos),
      ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
    ],
    ...(message.replyToTurnId ? { replyToTurnId: message.replyToTurnId } : {}),
    ...(message.replySnippet ? { replySnippet: message.replySnippet } : {}),
  }))
}

export async function* chatStream(
  modelId: string,
  messages: ChatMessage[],
  options: ChatStreamOptions = {},
): AsyncGenerator<StreamChunk> {
  try {
    if (options.signal?.aborted) throw Object.assign(new Error('The operation was cancelled.'), { name: 'AbortError' })
    console.log(
      '[aiService] act: baseUrl=%s conversationId=%s modelId=%s messages=%d',
      AUTH_BASE_URL,
      options.conversationId ?? 'new',
      modelId,
      messages.length,
    )
    const stepText = createStepText()
    // Plans and questions have their own UI, so their calls are never tool rows.
    const controlCalls = new Set<string | undefined>()
    const idempotencyKey = buildActStreamIdempotencyKey(options.turnId ?? '', options.variantIndex)

    const requestMode = options.requestMode ?? 'chat'
    const body: Record<string, unknown> = {
      modelId,
      turnId: options.turnId,
      variantIndex: options.variantIndex,
      messages: toUiMessages(messages),
      mode: requestMode,
    }
    if (options.temporaryChat) {
      body.temporaryChat = true
    } else {
      body.conversationId = options.conversationId
      if (options.conversationClientId) {
        body.conversationClientId = options.conversationClientId
        // First-turn create fields — web sends ask/act model ids so the server
        // creates the conversation with the right models.
        body.askModelIds = [modelId]
        body.actModelId = modelId
      }
    }
    if (options.indexedFileNames && options.indexedFileNames.length > 0) {
      body.indexedFileNames = options.indexedFileNames
      body.indexedAttachments = options.indexedAttachments ?? []
    }
    if (options.requestedToolIds && options.requestedToolIds.length > 0) {
      body.requestedToolIds = options.requestedToolIds
    }
    if (options.reasoning && options.reasoning !== 'provider-default') body.reasoning = options.reasoning
    if (options.memoryEnabled !== undefined) {
      body.memoryEnabled = options.memoryEnabled
    }
    if (options.mentions && options.mentions.length > 0) {
      body.mentions = options.mentions
    }
    if (options.replyContextForModel) {
      body.replyContextForModel = options.replyContextForModel
    }

    const workspaceId = options.workspaceId ?? convexWorkspaceId()
    if (getRequestWorkspaceId() !== workspaceId) throw new Error('Workspace changed. Reopen this chat.')
    if (options.again && !options.temporaryChat) body.liveTransport = 'convex'
    if (!options.temporaryChat && !options.again) {
      const user = messages.findLast(message => message.role === 'user')
      if (!user || !options.turnId) throw new Error('This message could not be submitted.')
      const parts: PersonalTurn['parts'] = [
        ...photoParts(user.photos),
        { type: 'text', text: user.content },
      ]
      const submitted = await submitPersonalTurn({
        conversationId: options.conversationId as PersonalTurn['conversationId'], clientId: options.conversationClientId,
        turnId: options.turnId, modelId, mode: 'act', contentType: 'text', parts,
        attachmentNames: options.indexedFileNames,
        userMetadata: { indexedAttachments: options.indexedAttachments, mentions: options.mentions as NonNullable<PersonalTurn['userMetadata']>['mentions'] },
        replyToTurnId: user.replyToTurnId, replySnippet: user.replySnippet,
      }, workspaceId, options.signal)
      if (options.signal?.aborted) throw Object.assign(new Error('The operation was cancelled.'), { name: 'AbortError' })
      body.conversationId = submitted.conversationId
      // The saved chat is already open live, so the reply is read from there. A long reply then never depends on one
      // request staying open, which phones cut whenever the app leaves the screen or the network changes.
      body.liveTransport = 'convex'
      delete body.conversationClientId
      yield { type: 'start', content: '', metadata: { conversationId: submitted.conversationId } }
    }

    for await (const chunk of appXhrStreamSse<UiMessageChunk>('/api/v1/conversations/act', {
      method: 'POST',
      headers: { 'x-overlay-workspace-id': workspaceId, 'Idempotency-Key': idempotencyKey },
      json: body,
      signal: options.signal,
    })) {
      if (options.signal?.aborted) throw Object.assign(new Error('The operation was cancelled.'), { name: 'AbortError' })
      switch (chunk.type) {
        case 'start-step':
          stepText.startStep()
          break
        case 'reset-step':
          stepText.resetStep()
          break
        case 'finish-step':
          yield* stepText.finishStep()
          break
        case 'text-delta':
          yield* stepText.text(chunk.delta, chunk.id)
          break
        case 'reasoning-delta':
          yield { type: 'reasoning', content: chunk.delta, id: chunk.id }
          break
        case 'tool-input-available':
          if (chunk.toolName.startsWith('harness_') && chunk.toolName !== 'harness_wait') {
            controlCalls.add(chunk.toolCallId)
            break
          }
          yield {
            type: 'tool',
            content: '',
            toolCallId: chunk.toolCallId,
            toolName: chunk.toolName,
            state: 'input-available',
            input: chunk.input,
          }
          break
        case 'tool-output-available':
          if (controlCalls.has(chunk.toolCallId)) break
          yield {
            type: 'tool',
            content: '',
            toolCallId: chunk.toolCallId,
            state: 'output-available',
            output: chunk.output,
          }
          break
        case 'tool-output-error':
          if (controlCalls.has(chunk.toolCallId)) break
          yield {
            type: 'tool',
            content: chunk.errorText,
            toolCallId: chunk.toolCallId,
            state: 'output-error',
          }
          break
        case 'file':
          yield {
            type: 'file',
            content: '',
            url: chunk.url,
            mediaType: chunk.mediaType,
          }
          break
        case 'start':
          yield { type: 'start', content: '', metadata: chunk.messageMetadata }
          break
        case 'finish':
          yield { type: 'finish', content: '', metadata: chunk.messageMetadata }
          break
        case 'error':
          yield { type: 'error', content: chunk.errorText }
          break
        default:
          break
      }
    }

    yield { type: 'done', content: '' }
  } catch (error) {
    console.error('[aiService] act failed')
    // Only refusals the person can act on are explained; anything else stays a plain "try again".
    const refusal = error instanceof OverlayApiError && [402, 403, 429].includes(error.status) ? error : null
    yield { type: 'error', content: getChatErrorMessage(error), reason: refusal?.message, needsPlan: refusal?.isBudgetExceeded }
  }
}

export async function uploadDocument(uri: string, name: string, mimeType: string, options: { workspaceId?: string; signal?: AbortSignal } = {}): Promise<{ ids: string[]; name: string }> {
  const form = new FormData()
  form.append('file', { uri, name, type: mimeType } as unknown as Blob)
  // React Native percent-encodes the name above, so a space would show up as %20.
  form.append('name', name)
  const res = await appRequest('/api/v1/files/ingest-document', {
    method: 'POST',
    formData: form,
    workspaceId: options.workspaceId,
    signal: options.signal,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || 'Could not index file')
  }
  const data = (await res.json().catch(() => ({}))) as { ids?: string[]; name?: string }
  const ids = Array.isArray(data.ids) ? data.ids.map((id) => String(id)) : []
  return { ids, name: data.name ?? name }
}

export async function stopConversation(conversationId: string, messageId?: string, options: {
  workspaceId?: string
  signal?: AbortSignal
  partialContent?: string
  partialParts?: Array<Record<string, unknown>>
} = {}): Promise<void> {
  const res = await appRequest('/api/v1/conversations/stop', {
    method: 'POST',
    workspaceId: options.workspaceId,
    signal: options.signal,
    json: {
      conversationId,
      messageId,
      ...(options.partialContent !== undefined ? { partialContent: options.partialContent } : {}),
      ...(options.partialParts !== undefined ? { partialParts: options.partialParts } : {}),
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || 'Could not stop generation')
  }
}

function getChatErrorMessage(error: unknown): string {
  if (error instanceof Error && error.name === 'AbortError') {
    return 'The backend did not return a chat response before the mobile request timed out.'
  }

  if (error instanceof Error) {
    return error.message
  }

  return String(error)
}
