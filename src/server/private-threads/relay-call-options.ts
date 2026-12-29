import 'server-only'

import type { LanguageModelV4CallOptions, LanguageModelV4FunctionTool, LanguageModelV4Prompt } from '@ai-sdk/provider'

/**
 * What one private-thread model call may ask of a provider. The computer builds the request and the token holder could
 * send anything, so the server rebuilds the call from known fields instead of passing it on. Left out on purpose:
 * headers (they could replace a saved key), call-level provider options (they can replace the model or add fallbacks,
 * plugins and remote MCP servers), provider-run tools, files the provider would fetch or look up in the key owner's
 * account, and raw chunks. A message part keeps only the values a provider needs to continue its own reasoning.
 */
export class RelayCallError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RelayCallError'
  }
}

type Fields = Record<string, unknown>
type ProviderOptions = NonNullable<LanguageModelV4CallOptions['providerOptions']>

/** Used when the model's own limit is unknown, as for cloud agent turns. */
export const DEFAULT_RELAY_OUTPUT_TOKENS = 32_000
const MAX_TOOLS = 512
const CONTINUATION_PROVIDERS = ['anthropic', 'azure', 'bedrock', 'google', 'googleVertex', 'openai', 'vertex', 'xai'] as const
const CONTINUATION_FIELDS = ['itemId', 'phase', 'reasoningEncryptedContent', 'redactedData', 'signature', 'thoughtSignature'] as const
const REASONING = ['provider-default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const

function invalid(what: string): never {
  throw new RelayCallError(`The model call was not valid: ${what}.`)
}

function fields(value: unknown, what: string): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : invalid(what)
}

function text(value: unknown, what: string): string {
  return typeof value === 'string' ? value : invalid(what)
}

function list(value: unknown, what: string): unknown[] {
  return Array.isArray(value) ? value : invalid(what)
}

/**
 * The OpenAI SDK turns calls and results with these names into provider-run items, even without such a tool: a
 * `tool_search` result can carry a remote MCP server. No tool on the computer has these names.
 */
const RESERVED_TOOL_NAMES = new Set(['tool_search', 'programmatic_tool_calling'])

function toolName(value: unknown): string {
  const name = text(value, 'a tool has no name')
  return RESERVED_TOOL_NAMES.has(name) ? invalid('a tool has a reserved name') : name
}

/**
 * A model can make up a reserved name; the AI SDK then saves that call with an error result. Refusing the history
 * would break the thread for good, so the call and its result both get a harmless name.
 */
function pastToolName(value: unknown): string {
  const name = text(value, 'a tool call has no name')
  return RESERVED_TOOL_NAMES.has(name) ? 'unavailable_tool' : name
}

/**
 * File contents as standard base64. SDKs read some strings, such as "file-abc", as ids of stored files, but standard
 * base64 has no "-". Bytes won't do: the OpenAI-compatible SDK writes them out as a list of numbers in tool results.
 */
function base64(value: unknown): string {
  if (value instanceof Uint8Array) return Buffer.from(value).toString('base64')
  const encoded = text(value, 'files must be sent with the call')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0) return invalid('a file is not valid base64')
  return encoded
}

/** Reasoning signatures, encrypted reasoning and item ids; nothing that changes how a provider runs the call. */
function continuation(part: Fields): { providerOptions?: ProviderOptions } {
  if (!part.providerOptions || typeof part.providerOptions !== 'object') return {}
  const kept: ProviderOptions = {}
  for (const provider of CONTINUATION_PROVIDERS) {
    const source = (part.providerOptions as Fields)[provider]
    if (!source || typeof source !== 'object') continue
    const values = CONTINUATION_FIELDS.flatMap((name) => {
      const value = (source as Fields)[name]
      return typeof value === 'string' ? [[name, value] as const] : []
    })
    if (values.length) kept[provider] = Object.fromEntries(values)
  }
  return Object.keys(kept).length ? { providerOptions: kept } : {}
}

/** Only file contents sent with the call. A URL or a provider's file id would be read with the key owner's access. */
function file(part: Fields) {
  const data = fields(part.data, 'a file has no contents')
  const common = {
    type: 'file' as const,
    mediaType: text(part.mediaType, 'a file has no type'),
    ...(typeof part.filename === 'string' ? { filename: part.filename } : {}),
  }
  if (data.type === 'text') return { ...common, data: { type: 'text' as const, text: text(data.text, 'a file has no text') } }
  if (data.type === 'data') return { ...common, data: { type: 'data' as const, data: base64(data.data) } }
  return invalid('files must be sent with the call')
}

function toolOutput(value: unknown) {
  const output = fields(value, 'a tool result is empty')
  switch (output.type) {
    case 'text':
    case 'error-text':
      return { type: output.type, value: text(output.value, 'a tool result is not text') }
    case 'json':
    case 'error-json':
      return { type: output.type, value: output.value ?? null }
    case 'execution-denied':
      return { type: output.type, ...(typeof output.reason === 'string' ? { reason: output.reason } : {}) }
    case 'content':
      return {
        type: output.type,
        value: list(output.value, 'a tool result is empty').map((entry) => {
          const item = fields(entry, 'a tool result is not valid')
          if (item.type === 'text') return { type: 'text' as const, text: text(item.text, 'a tool result is not text') }
          return item.type === 'file' ? file(item) : invalid('a tool result has an unsupported part')
        }),
      }
    default:
      return invalid('a tool result has an unsupported type')
  }
}

const PARTS_BY_ROLE: Record<string, readonly string[]> = {
  user: ['text', 'file'],
  // No tool results here: those are results from tools the provider ran.
  assistant: ['text', 'file', 'reasoning', 'tool-call'],
  tool: ['tool-result'],
}

function part(value: unknown, role: string) {
  const entry = fields(value, 'a message part is not valid')
  if (typeof entry.type !== 'string' || !PARTS_BY_ROLE[role]!.includes(entry.type)) return invalid('a message has an unsupported part')
  if (entry.providerExecuted) return invalid('tools the provider runs are not supported')
  const kept = continuation(entry)
  switch (entry.type) {
    case 'text':
    case 'reasoning':
      return { type: entry.type, text: text(entry.text, 'a message has no text'), ...kept }
    case 'file':
      return { ...file(entry), ...kept }
    case 'tool-call':
      return {
        type: entry.type, toolCallId: text(entry.toolCallId, 'a tool call has no id'),
        toolName: pastToolName(entry.toolName), input: entry.input ?? {}, ...kept,
      }
    default:
      return {
        type: 'tool-result' as const, toolCallId: text(entry.toolCallId, 'a tool result has no id'),
        toolName: pastToolName(entry.toolName), output: toolOutput(entry.output), ...kept,
      }
  }
}

// Old desktop hosts persisted a native media call and its error together in the
// assistant message. Drop only that failed pair before validating the remaining history.
function recoverMediaHistory(content: unknown[]) {
  const failed = new Map<string, string>()
  for (const item of content) {
    const call = item as Fields | null
    if (call?.type === 'tool-call' && call.providerExecuted === true && typeof call.toolCallId === 'string'
      && (call.toolName === 'image_generation' || call.toolName === 'video_generation')) {
      failed.set(call.toolCallId, call.toolName)
    }
  }
  if (!failed.size) return content
  const pairs = new Set<string>()
  for (const item of content) {
    const result = item as Fields | null
    if (result?.type !== 'tool-result' || typeof result.toolCallId !== 'string'
      || !failed.has(result.toolCallId) || failed.get(result.toolCallId) !== result.toolName) continue
    const output = result.output as Fields | null
    if (output?.type === 'error-text' || output?.type === 'error-json') pairs.add(result.toolCallId)
  }
  return content.flatMap(item => {
    const part = item as Fields | null
    if (typeof part?.toolCallId !== 'string' || !pairs.has(part.toolCallId) || failed.get(part.toolCallId) !== part.toolName) return [item]
    if (part.type === 'tool-result') return []
    if (part.type === 'tool-call' && part.providerExecuted === true) {
      return [{ type: 'text', text: 'The previous media request failed. No usable result was returned.' }]
    }
    return [item]
  })
}

/**
 * Claude replies start with a part that only names the provider's message and its usage. Computers saved it before the
 * relay stopped sending it (`relayedPart`), and refusing it would stop those threads for good. It says nothing to a model.
 */
function isReplyMarker(item: unknown): boolean {
  const entry = item as Fields | null
  return entry?.type === 'custom' && entry.kind === 'anthropic.message_start'
}

/** Whether the computer may get this part of a reply. It sends back what it saved, and `part` refuses custom parts. */
export function relayedPart(item: { type: string }): boolean {
  return item.type !== 'custom'
}

function prompt(value: unknown): LanguageModelV4Prompt {
  return list(value, 'there are no messages').map((entry) => {
    const message = fields(entry, 'a message is not valid')
    if (message.role === 'system') return { role: 'system', content: text(message.content, 'instructions are not text') }
    if (typeof message.role !== 'string' || !Object.hasOwn(PARTS_BY_ROLE, message.role)) return invalid('a message has an unsupported role')
    const role = message.role
    const content = list(message.content, 'a message has no content')
      // The computer has already acted on its own approvals; a provider never needs them.
      .filter((item) => !(role === 'tool' && (item as Fields | null)?.type === 'tool-approval-response'))
      .filter((item) => !(role === 'assistant' && isReplyMarker(item)))
    return { role, content: (role === 'assistant' ? recoverMediaHistory(content) : content).map((item) => part(item, role)) }
  }) as LanguageModelV4Prompt
}

function tools(value: unknown): LanguageModelV4FunctionTool[] {
  const entries = list(value, 'tools are not a list')
  if (entries.length > MAX_TOOLS) return invalid('there are too many tools')
  return entries.map((entry) => {
    const tool = fields(entry, 'a tool is not valid')
    if (tool.type !== 'function') return invalid('tools the provider runs are not supported')
    return {
      type: 'function',
      name: toolName(tool.name),
      ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
      inputSchema: fields(tool.inputSchema, 'a tool has no input schema') as LanguageModelV4FunctionTool['inputSchema'],
      ...(typeof tool.strict === 'boolean' ? { strict: tool.strict } : {}),
    }
  })
}

function toolChoice(value: unknown): NonNullable<LanguageModelV4CallOptions['toolChoice']> {
  const choice = fields(value, 'the tool choice is not valid')
  // Not one tool by name: the OpenAI SDK reads names such as "web_search" and "mcp" as its own hosted tools.
  return choice.type === 'auto' || choice.type === 'none' || choice.type === 'required'
    ? { type: choice.type } : invalid('the tool choice is not valid')
}

function responseFormat(value: unknown): NonNullable<LanguageModelV4CallOptions['responseFormat']> {
  const format = fields(value, 'the reply format is not valid')
  if (format.type === 'text') return { type: 'text' }
  if (format.type !== 'json') return invalid('the reply format is not valid')
  return {
    type: 'json',
    ...(format.schema ? { schema: fields(format.schema, 'the reply format is not valid') } : {}),
    ...(typeof format.name === 'string' ? { name: format.name } : {}),
    ...(typeof format.description === 'string' ? { description: format.description } : {}),
  } as NonNullable<LanguageModelV4CallOptions['responseFormat']>
}

export type RelayModelLimits = {
  /** The model's own output limit, when known. */
  maxOutputTokens: number | null
  /** Overlay's gateway uses only providers that don't keep the call, as for cloud turns on models that allow it. */
  zeroDataRetention: boolean
}

export function relayCallOptions(raw: Record<string, unknown>, limits: RelayModelLimits): LanguageModelV4CallOptions {
  const limit = Math.min(limits.maxOutputTokens ?? DEFAULT_RELAY_OUTPUT_TOKENS, DEFAULT_RELAY_OUTPUT_TOKENS)
  const asked = raw.maxOutputTokens
  const options: LanguageModelV4CallOptions = {
    prompt: prompt(raw.prompt),
    // Always set: some providers otherwise stop at 4,096 tokens.
    maxOutputTokens: typeof asked === 'number' && Number.isSafeInteger(asked) && asked > 0 ? Math.min(asked, limit) : limit,
    // The provider doesn't keep the reply for later calls, so a call can't refer to anything stored in the key owner's
    // account. Reasoning continues from the encrypted content the computer sends back.
    providerOptions: {
      openai: { store: false },
      azure: { store: false },
      ...(limits.zeroDataRetention ? { gateway: { zeroDataRetention: true } } : {}),
    },
  }
  for (const name of ['temperature', 'topP', 'topK', 'presencePenalty', 'frequencyPenalty', 'seed'] as const) {
    const value = raw[name]
    if (typeof value === 'number' && Number.isFinite(value)) options[name] = value
  }
  if (Array.isArray(raw.stopSequences)) options.stopSequences = raw.stopSequences.map((value) => text(value, 'a stop sequence is not text'))
  if (raw.tools != null) options.tools = tools(raw.tools)
  if (raw.toolChoice != null) options.toolChoice = toolChoice(raw.toolChoice)
  if (raw.responseFormat != null) options.responseFormat = responseFormat(raw.responseFormat)
  const reasoning = REASONING.find((level) => level === raw.reasoning)
  if (reasoning) options.reasoning = reasoning
  return options
}
