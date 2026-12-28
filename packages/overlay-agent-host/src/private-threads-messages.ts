import { readRunAnswer, RUN_QUESTION_TOOL, RUN_WAIT_TOOL } from '@layernorm/overlay-agent-bridge-protocol'
import type { FolderChange, PrivateUIMessage } from './private-threads-protocol.js'
import { RECALL_PIECE_CHARACTERS } from './private-threads-limits.js'

/** The folder change saved after a message, or null. */
export function folderChangeOf(message: PrivateUIMessage | null | undefined): FolderChange | null {
  const change = (message?.metadata as { folderChange?: FolderChange } | undefined)?.folderChange
  return change ? { from: change.from ?? null, to: change.to ?? null } : null
}

/** The message with this folder change after it, or with none when the folder ends up where it was. */
export function withFolderChange(message: PrivateUIMessage, change: FolderChange | null): PrivateUIMessage {
  const { folderChange: _old, ...metadata } = (message.metadata ?? {}) as Record<string, unknown>
  void _old
  if (change && change.from !== change.to) return { ...message, metadata: { ...metadata, folderChange: change } }
  const { metadata: _metadata, ...rest } = message
  void _metadata
  return Object.keys(metadata).length ? { ...rest, metadata } : rest
}

/** What the host reads of a message's tool part; the AI SDK's own type depends on the tools of one turn. */
export type ToolPart = {
  type: string
  toolName?: string
  toolCallId: string
  state: string
  input?: unknown
  output?: unknown
  errorText?: string
  approval?: { id: string; approved?: boolean; reason?: string }
}

export function toolPart(part: unknown): ToolPart | null {
  const value = part as Partial<ToolPart> | null
  const isTool = typeof value?.type === 'string' && (value.type.startsWith('tool-') || value.type === 'dynamic-tool')
  return isTool && typeof value.toolCallId === 'string' ? value as ToolPart : null
}

export function toolName(part: ToolPart): string {
  return part.type === 'dynamic-tool' ? part.toolName ?? 'tool' : part.type.slice('tool-'.length)
}

const IMAGE_FIELD = 'imageBase64'

/** JSON without the images tools return, which are counted but never searched, recalled or compared. */
export function jsonWithoutImages(value: unknown, onImage?: (characters: number) => void): string {
  return JSON.stringify(value, (key, entry: unknown) => {
    if (key !== IMAGE_FIELD || typeof entry !== 'string') return entry
    onImage?.(entry.length)
    return undefined
  }) ?? ''
}

/** The calls in a message, and what each finished file edit changed. */
/** Plans and questions have their own place in the app, so like its tool rows, activity leaves their calls out. */
function isShownCall(call: ToolPart): boolean {
  const name = toolName(call)
  return !name.startsWith('harness_') || name === RUN_WAIT_TOOL
}

export function toolCallRows(message: PrivateUIMessage): { part: number; path: string | null; added: number | null; removed: number | null }[] {
  return message.parts.flatMap((entry, part) => {
    const call = message.role === 'assistant' ? toolPart(entry) : null
    if (!call || !isShownCall(call)) return []
    const edit = fileEdit(call)
    return [{ part, path: edit?.path ?? null, added: edit?.added ?? null, removed: edit?.removed ?? null }]
  })
}

/**
 * The lines a file tool changed, counted as tool rows show them (`describeToolCall` in `@overlay/chat-core`, which a
 * published package can't import). `src/features/chat/components/private-threads/host-activity.test.ts` compares both.
 */
export function fileEdit(call: ToolPart): { path: string; added: number; removed: number } | null {
  const name = toolName(call)
  if ((name !== 'computer_write_file' && name !== 'computer_edit_file') || call.state !== 'output-available') return null
  const input = record(call.input)
  const output = record(call.output)
  const path = typeof input.path === 'string' ? input.path.trim() : ''
  if (!path || output.success === false) return null
  if (typeof output.linesAdded === 'number' && typeof output.linesRemoved === 'number') {
    return { path, added: output.linesAdded, removed: output.linesRemoved }
  }
  if (output.created !== true) return null
  // Missing contents can't be counted, which is not the same as an empty file.
  const { contents } = input
  if (typeof contents !== 'string') return null
  return { path, added: contents ? contents.split('\n').length - (contents.endsWith('\n') ? 1 : 0) : 0, removed: 0 }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

/** Their results only repeat the thread, so they aren't searched or summarized themselves. */
export const RECALL_TOOLS = { search: 'search_this_thread', read: 'read_this_thread' } as const
const RECALL_TOOL_NAMES = new Set<string>(Object.values(RECALL_TOOLS))

/** A message's text in order: what was said, and every tool call with its result. */
export function messageSections(message: PrivateUIMessage): { said: boolean; text: string }[] {
  return message.parts.flatMap((part): { said: boolean; text: string }[] => {
    if (part.type === 'text') return part.text.trim() ? [{ said: true, text: part.text.trim() }] : []
    const call = toolPart(part)
    if (!call || RECALL_TOOL_NAMES.has(toolName(call))) return []
    const result = call.state === 'output-available' ? jsonWithoutImages(call.output) : call.errorText ?? call.state
    return [{ said: false, text: `[${toolName(call)}] ${jsonWithoutImages(call.input)}\nResult: ${result}` }]
  })
}

export function messageText(message: PrivateUIMessage): string {
  return messageSections(message).map(({ text }) => text).join('\n\n')
}

/** Splits text without losing any of it, between words where it can. */
export function textPieces(text: string, size = RECALL_PIECE_CHARACTERS): string[] {
  const pieces: string[] = []
  for (let start = 0; start < text.length;) {
    let end = Math.min(text.length, start + size)
    if (end < text.length) {
      const space = text.lastIndexOf(' ', end)
      if (space > start + size / 2) end = space + 1
      // Never between the halves of one character.
      else if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
    }
    pieces.push(text.slice(start, end))
    start = end
  }
  return pieces
}

/**
 * Applies the person's decisions and answers to what the saved reply is waiting for. A question takes only an answer
 * and an approval only a decision, every one needs its own, and nothing else in the reply can change.
 */
export function answerReply(
  reply: PrivateUIMessage | null,
  decisions: readonly { id: string; approved: boolean; reason?: string }[],
  answers: readonly { toolCallId: string; answer: string }[] = [],
): PrivateUIMessage {
  const questions = new Set(pendingQuestions(reply))
  const said = new Map(answers.map(answer => [answer.toolCallId, answer.answer]))
  const decided = pendingApprovals(reply).length || decisions.length ? answerApprovals(reply, decisions) : reply
  if (!decided || (decisions.length === 0 && questions.size === 0) || answers.some(answer => !questions.has(answer.toolCallId))) {
    throw new Error('This request is no longer waiting for an answer. Open the thread again to see where it is.')
  }
  if (said.size !== answers.length) throw new Error('Answer each question once.')
  if (said.size !== questions.size) throw new Error('Answer every question before continuing.')
  return mapToolParts(decided, (call) => {
    if (!isPendingQuestion(call)) return call
    const output = readRunAnswer({ answer: said.get(call.toolCallId) })
    if (!output) throw new Error('This answer is empty or too long.')
    return { ...call, state: 'output-available', output }
  })
}

function isPendingQuestion(call: ToolPart): boolean {
  return call.type === `tool-${RUN_QUESTION_TOOL}` && call.state === 'input-available'
}

/** The calls of the questions a reply is waiting for. */
export function pendingQuestions(message: PrivateUIMessage | null): string[] {
  if (message?.role !== 'assistant') return []
  return message.parts.flatMap((part) => {
    const call = toolPart(part)
    return call && isPendingQuestion(call) ? [call.toolCallId] : []
  })
}

/** Whether a reply waits for the person: an approval or a question. */
export function waitsForPerson(message: PrivateUIMessage | null): boolean {
  return pendingApprovals(message).length > 0 || pendingQuestions(message).length > 0
}

/** Applies the person's decisions to the actions the saved reply is waiting for. Nothing else in the reply can change. */
export function answerApprovals(
  reply: PrivateUIMessage | null,
  answers: readonly { id: string; approved: boolean; reason?: string }[],
): PrivateUIMessage {
  const waiting = new Set(pendingApprovals(reply))
  const given = new Map(answers.map(answer => [answer.id, answer]))
  if (!reply || waiting.size === 0 || answers.some(answer => !waiting.has(answer.id))) {
    throw new Error('This request is no longer waiting for an answer. Open the thread again to see where it is.')
  }
  if (given.size !== answers.length) throw new Error('Answer each request once.')
  if (given.size !== waiting.size) throw new Error('Answer every request before continuing.')
  return mapToolParts(reply, (call) => {
    const answer = call.state === 'approval-requested' && call.approval ? given.get(call.approval.id) : undefined
    if (!answer) return call
    const { approved, reason } = answer
    return { ...call, state: 'approval-responded', approval: { ...call.approval!, approved, ...(reason ? { reason } : {}) } }
  })
}

export function pendingApprovals(message: PrivateUIMessage | null): string[] {
  if (message?.role !== 'assistant') return []
  return message.parts.flatMap((part) => {
    const call = toolPart(part)
    return call?.state === 'approval-requested' && call.approval ? [call.approval.id] : []
  })
}

const FINISHED = new Set(['output-available', 'output-error', 'output-denied'])

/**
 * Ends the calls a reply left open: stopped, interrupted, or waiting for an approval a newer message passed by. They
 * can't finish any more, and a model refuses a conversation with a call that has no result.
 */
export function closeOpenCalls(message: PrivateUIMessage): PrivateUIMessage {
  return mapToolParts(message, (call) => {
    if (FINISHED.has(call.state)) return call
    if (call.state === 'approval-requested' && call.approval) {
      return { ...call, state: 'output-denied', approval: { ...call.approval, approved: false, reason: 'It was not approved.' } }
    }
    if (call.state === 'approval-responded' && call.approval?.approved === false) return { ...call, state: 'output-denied' }
    if (isPendingQuestion(call)) return { ...call, state: 'output-error', errorText: 'The person did not answer this.' }
    const { output: _output, ...rest } = call
    void _output
    return {
      ...rest, state: 'output-error', input: call.input ?? {},
      errorText: call.state === 'input-streaming' ? 'It was stopped before it ran.' : 'It was stopped before it finished, so it may have run in part.',
    }
  })
}

function mapToolParts(message: PrivateUIMessage, change: (call: ToolPart) => ToolPart): PrivateUIMessage {
  let changed = false
  const parts = message.parts.map((part) => {
    const call = toolPart(part)
    if (!call) return part
    const next = change(call)
    if (next === call) return part
    changed = true
    return next as unknown as typeof part
  })
  return changed ? { ...message, parts } : message
}

/** Draft suggestions stay in the composer. Keep them out of future requests. */
export function withoutDraftSuggestions(message: PrivateUIMessage): PrivateUIMessage {
  if (message.role !== 'assistant') return message
  const parts = message.parts.map(part => {
    if (part.type !== 'text' || !part.providerMetadata?.overlay?.followUps) return part
    const providerMetadata = { ...part.providerMetadata, overlay: { ...part.providerMetadata.overlay } }
    delete providerMetadata.overlay.followUps
    return { ...part, providerMetadata }
  })
  return { ...message, parts }
}
