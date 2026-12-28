import type { UIMessage, UIMessageChunk } from 'ai'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { MAX_APPROVAL_ANSWERS, MAX_SEARCH_CHARACTERS, MAX_USER_MESSAGE_CHARACTERS } from './private-threads-limits.js'
import type { CheckpointSummary, UndoResult } from './private-threads-checkpoints.js'

/**
 * The private-thread service speaks this protocol with Overlay Desktop over the
 * Node.js IPC channel of `overlay-agent-host private`. Nothing here goes to the network:
 * the only outbound calls are to the model provider the person chose.
 */
export const PRIVATE_THREADS_PROTOCOL_VERSION = 2 as const

/**
 * Marks a host that returns pages, takes only new messages and reports activity (protocol version 2). Overlay Desktop
 * looks for it in the bundled host before it offers them to the page.
 */
export const THREAD_PAGES_FEATURE = 'overlay-private-thread-pages'

/** Marks a host that keeps per-turn file checkpoints and answers `checkpoint` and `undo`. */
export const THREAD_UNDO_FEATURE = 'overlay-private-thread-undo'

/** Marks a host whose new messages can carry images. */
export const THREAD_FILES_FEATURE = 'overlay-private-thread-files'

/** Marks a host that can create a thread continuing a cloud thread (`create` with `continues`). */
export const THREAD_MOVES_FEATURE = 'overlay-private-thread-moves'

/** Marks a host that can delete, retry and branch a turn, and change a thread's folder after its first message. */
export const THREAD_TURN_ACTIONS_FEATURE = 'overlay-private-thread-turn-actions'

/** The most of a cloud thread's words a thread moved here starts with. Overlay sends at most 60,000. */
export const MAX_EARLIER_CHARACTERS = 100_000

export type PrivateUIMessage = UIMessage
/**
 * The person changed the thread's folder after this message: saved in its `metadata`, so pages, branches and synced
 * copies carry it. Full paths, or null for no folder.
 */
export type FolderChange = { from: string | null; to: string | null }
export type PrivateThreadOwner = { userId: string; workspaceId: string }
export type PrivateThread = PrivateThreadOwner & {
  id: string
  agentId: string
  title: string
  folder: string | null
  /** `provider/model`, for example `anthropic/claude-sonnet-4-5`. */
  model: string | null
  /** The person's cloud thread this one continues, after they moved it to this computer. */
  continues?: string | null
  createdAt: number
  updatedAt: number
}

/** Providers called with the person's own API key. */
export const privateModelProviders = ['anthropic', 'openai', 'google', 'openrouter'] as const
export type PrivateModelProvider = (typeof privateModelProviders)[number]
/** How a private thread calls a model: a key, or Overlay's relay (`overlay`): its models or the agent's connection. */
export type PrivateModelSource = PrivateModelProvider | 'overlay'

/** Model sources this host can run; Overlay Desktop reads them from the `ready` message. */
export const PRIVATE_MODEL_SOURCES = ['key', 'overlay'] as const

const id = z.string().trim().min(1).max(200)
const owner = z.object({ userId: id, workspaceId: id }).strict()
const folder = z.string().trim().min(1).max(4096).refine(isAbsolute, 'Folders must be absolute paths.')
const modelId = z.string().trim().min(1).max(200)
const overlayOrigin = (message: string) => z.string().url().max(2_048)
  .refine(value => /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(value), message)
/** When a token expires, by this computer's clock. */
const tokenExpiry = z.number().int().positive().optional()
/**
 * How this turn calls its model. Secrets are read by Overlay Desktop for this run only and never stored by the host:
 * a key from the Keychain, or a short-lived token for Overlay's model relay.
 */
const turnModel = z.union([
  z.object({ provider: z.enum(privateModelProviders), modelId, apiKey: z.string().min(1).max(4_096) }).strict(),
  z.object({
    provider: z.literal('overlay'),
    /** An Overlay catalog id (`anthropic/claude-sonnet-4.6`) or the agent's connection (`byok/<connection>/<model>`). */
    modelId,
    relay: z.object({
      url: overlayOrigin('Overlay models need https.'), token: z.string().min(1).max(4_096), expiresAt: tokenExpiry,
    }).strict(),
    /** The model's context window in Overlay's catalog, when it lists one. */
    contextWindow: z.number().int().positive().optional(),
  }).strict(),
])
export type PrivateTurnModel = z.output<typeof turnModel>

/**
 * An MCP server that runs on this computer (stdio). Overlay Desktop keeps the list and reads the environment values
 * from the Keychain for each turn; the host holds them in memory only while the server runs.
 */
export const localMcpServerSchema = z.object({
  id,
  name: z.string().trim().min(1).max(100),
  command: z.string().trim().min(1).max(4_096),
  args: z.array(z.string().max(4_096)).max(100),
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(200), z.string().max(32_768))
    .refine(value => Object.keys(value).length <= 100, 'Too many environment values.'),
  cwd: folder.optional(),
}).strict()
export type LocalMcpServer = z.output<typeof localMcpServerSchema>

/** Opaque: a page's `older`, `newer`, `next` value. The store checks its shape. */
const cursor = z.string().min(1).max(250)
const whole = z.number().int().min(0)
const pageRequest = z.union([
  z.object({ before: id }).strict(),
  z.object({ after: id }).strict(),
  z.object({ around: id }).strict(),
])
export type PrivatePageRequest = z.output<typeof pageRequest> | Record<string, never>

/**
 * All a page may add to a thread: one new message from the person, or their answers to the actions the latest saved
 * reply is waiting for. Everything else in the thread comes from this computer's database.
 */
const MAX_MESSAGE_FILES = 8
const MAX_MESSAGE_FILES_CHARACTERS = 4_500_000
const messageFile = z.object({
  name: z.string().trim().min(1).max(255),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
  url: z.string().startsWith('data:image/').max(1_600_000),
}).strict()

const newInput = z.union([
  z.object({
    message: z.object({
      id,
      text: z.string()
        .refine(value => value.length <= MAX_USER_MESSAGE_CHARACTERS, 'This message is too long. Put the text in a file in the thread\'s folder instead.'),
      /** Images, already scaled down by the page. */
      files: z.array(messageFile).max(MAX_MESSAGE_FILES).optional(),
    }).strict()
      .refine(message => message.text.trim().length > 0 || (message.files?.length ?? 0) > 0, 'Write a message first.')
      .refine(message => (message.files ?? []).reduce((total, file) => total + file.url.length, 0) <= MAX_MESSAGE_FILES_CHARACTERS,
        'Too much image data attached. Remove an image or use smaller ones.'),
  }).strict(),
  z.object({
    approvals: z.array(z.object({ id, approved: z.boolean(), reason: z.string().max(10_000).optional() }).strict())
      .max(MAX_APPROVAL_ANSWERS),
    /** Answers to the reply's questions, checked again against the saved reply. */
    answers: z.array(z.object({ toolCallId: z.string().min(1).max(500), answer: z.string().max(32_000) }).strict())
      .max(MAX_APPROVAL_ANSWERS).optional(),
  }).strict().refine(value => value.approvals.length > 0 || (value.answers?.length ?? 0) > 0, 'There is nothing to answer.'),
])
export type PrivateTurnInput = z.output<typeof newInput>

export const privateRequestSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('list'), owner, after: cursor.optional() }).strict(),
  /** The latest page of messages, or another one. */
  z.object({
    method: z.literal('get'), owner, threadId: id, page: pageRequest.optional(),
    /** For pages older than `localThreadPages`, which can't load the rest of a large message. */
    whole: z.literal(true).optional(),
  }).strict(),
  /** More of a message that was too large to send whole. */
  z.object({
    method: z.literal('pieces'), owner, threadId: id, messageId: id, revision: whole,
    from: z.union([z.object({ before: cursor }).strict(), z.object({ after: cursor }).strict()]),
  }).strict(),
  /** One large part of such a message, a slice at a time. */
  z.object({
    method: z.literal('part'), owner, threadId: id, messageId: id, revision: whole, part: whole, from: whole,
  }).strict(),
  /** The thread's totals and its newest tool calls, or the ones before a cursor. */
  z.object({ method: z.literal('activity'), owner, threadId: id, before: cursor.optional() }).strict(),
  /** The person's search of one thread. */
  z.object({
    method: z.literal('search'), owner, threadId: id,
    words: z.string().trim().min(1).max(MAX_SEARCH_CHARACTERS), after: cursor.optional(),
  }).strict(),
  /** A page of the files the thread changed. */
  z.object({ method: z.literal('edits'), owner, threadId: id, after: cursor.optional() }).strict(),
  /** The latest turn whose file changes can be undone. */
  z.object({ method: z.literal('checkpoint'), owner, threadId: id }).strict(),
  /** Undoes that turn's file changes, if `turnId` is still the latest. */
  z.object({ method: z.literal('undo'), owner, threadId: id, turnId: id }).strict(),
  z.object({
    method: z.literal('create'),
    owner,
    threadId: id,
    agentId: id,
    title: z.string().trim().min(1).max(200),
    folder: folder.nullable(),
    model: z.string().trim().min(1).max(200).nullable(),
    /**
     * The cloud thread this one continues, and what was said there, which the desktop app read from Overlay with its
     * own session. Never from the page.
     */
    continues: z.object({
      conversationId: id,
      earlier: z.string().max(MAX_EARLIER_CHARACTERS),
    }).strict().optional(),
  }).strict(),
  z.object({
    method: z.literal('send'),
    owner,
    threadId: id,
    turnId: id,
    input: newInput,
    model: turnModel,
    agent: z.object({
      name: z.string().trim().min(1).max(200),
      instructions: z.string().max(50_000).optional(),
    }).strict(),
    /** The folders this run may use: the thread's folder, or the person's work folder. */
    roots: z.array(folder).min(1).max(20),
    approvalMode: z.enum(['ask', 'auto']).default('ask'),
    /** The page can show a question and send back its answer. Without it the agent isn't offered the question tool. */
    questions: z.boolean().optional(),
    /**
     * The agent's Overlay tools for this turn: Overlay's MCP server and a short-lived token Overlay Desktop got for
     * this person, workspace and agent. Absent when the desktop could not get one; the turn then has only this
     * computer's tools.
     */
    overlay: z.object({
      url: overlayOrigin('Overlay tools need https.'),
      token: z.string().min(1).max(4_096),
      expiresAt: tokenExpiry,
    }).strict().optional(),
    /** MCP servers on this computer whose tools join this turn, when the agent's grant includes MCP servers. */
    localMcp: z.array(localMcpServerSchema).max(20).optional(),
  }).strict(),
  z.object({ method: z.literal('stop'), owner, threadId: id }).strict(),
  z.object({
    method: z.literal('update'), owner, threadId: id,
    title: z.string().trim().min(1).max(200).optional(),
    /** Null works in the person's work folder. Refused while a reply runs or waits for the person. */
    folder: folder.nullable().optional(),
  }).strict(),
  z.object({ method: z.literal('delete'), owner, threadId: id }).strict(),
  /** Deletes the exchange a message belongs to. `keepRequest` keeps the person's message, so it can be sent again. */
  z.object({ method: z.literal('deleteTurn'), owner, threadId: id, messageId: id, keepRequest: z.literal(true).optional() }).strict(),
  /** Starts a new thread here with a copy of this one up to and including a message. */
  z.object({ method: z.literal('branch'), owner, threadId: id, messageId: id, branchId: id }).strict(),
  /** Checks a key and lists the chat models it can use. */
  z.object({
    method: z.literal('models'),
    provider: z.enum(privateModelProviders),
    apiKey: z.string().min(1).max(4_096),
  }).strict(),
  /** Starts a local MCP server (or reuses it) and lists its tools, so Settings can show that it works. */
  z.object({ method: z.literal('mcpCheck'), server: localMcpServerSchema }).strict(),
  /** Stops a local MCP server that was removed or changed. */
  z.object({ method: z.literal('mcpStop'), serverId: id }).strict(),
])
export type PrivateRequest = z.input<typeof privateRequestSchema>
export type ParsedPrivateRequest = z.output<typeof privateRequestSchema>

/** Oldest message first. `older` and `newer` are the ids to ask for pages `before` and `after`, or null at that end. */
export type PrivateMessagePage = {
  messages: PrivateUIMessage[]
  older: string | null
  newer: string | null
  /** Messages in this page that were too large to send whole. Their `parts` are only the pieces listed here, in order. */
  shortened: PrivateShortened[]
}
/** A whole part, a slice of a long text part (`slice` counts them), or a placeholder for another large part (`large`). */
export type PrivateMessagePiece = {
  /** The part's place in the message. */
  part: number
  slice?: number
  large?: true
  /** The size of what this piece stands for. */
  bytes: number
  value: PrivateUIMessage['parts'][number]
}
/** Places to continue from, or null at that end of the message. */
export type PrivateMessagePieces = { pieces: PrivateMessagePiece[]; older: string | null; newer: string | null }
export type PrivateShortened = Omit<PrivateMessagePieces, 'pieces'> & {
  messageId: string
  /** Send back with every request for more. It changes when the message does. */
  revision: number
  /** The size of the whole message. */
  bytes: number
  pieces: Omit<PrivateMessagePiece, 'value'>[]
}
/** Some of a large part's JSON. `next` is where to continue, or null at its end. */
export type PrivatePartSlice = { json: string; next: number | null }
export type PrivateToolCall = {
  messageId: string
  toolCallId: string
  name: string
  /** The AI SDK's tool part state. */
  state: string
  input?: unknown
  /** Without the images tools return. */
  output?: unknown
}
export type PrivateActivity = {
  plan: { steps: { id: string; title: string; status: string }[]; phase: 'active' | 'waiting' | 'ended' } | null
  /** For the whole thread, not just this page. */
  totals: { calls: number; files: number; added: number; removed: number }
  /** Oldest first. `older` continues before them. */
  calls: PrivateToolCall[]
  older: string | null
}
export type PrivateEditPage = { edits: { path: string; added: number; removed: number }[]; next: string | null }

export type PrivateMessageSearch = {
  /** Newest message first. `number` counts messages from 1. */
  results: { messageId: string; number: number; from: 'person' | 'agent'; excerpt: string }[]
  /** Send back as `after` for older results. */
  next: string | null
  /** False while older messages are still being indexed. `next` then continues with them, even after a page without results. */
  complete: boolean
}

export type PrivateResults = {
  list: { threads: PrivateThread[]; running: string[]; next: string | null }
  get: { thread: PrivateThread; running: boolean } & PrivateMessagePage
  /** Null when the message changed or is gone: read its page again. */
  pieces: PrivateMessagePieces | null
  part: PrivatePartSlice | null
  activity: PrivateActivity
  edits: PrivateEditPage
  search: PrivateMessageSearch
  checkpoint: { checkpoint: CheckpointSummary | null }
  /** Null when that turn's changes were already undone or a later turn changed files. */
  undo: { undone: UndoResult | null }
  create: { thread: PrivateThread }
  send: { turnId: string }
  stop: { stopped: boolean }
  update: { thread: PrivateThread }
  delete: { deleted: boolean }
  deleteTurn: { deletedMessageIds: string[] }
  branch: { thread: PrivateThread }
  models: { models: { id: string; name: string }[] }
  mcpCheck: { tools: { name: string; description: string }[] }
  mcpStop: { stopped: boolean }
}

export type PrivateTurnState = 'running' | 'finished' | 'stopped' | 'error'
export type PrivateEvent =
  | { kind: 'chunk'; threadId: string; turnId: string; chunk: UIMessageChunk }
  | { kind: 'turn'; threadId: string; turnId: string; state: PrivateTurnState; error?: string }
  | { kind: 'threads'; owner: PrivateThreadOwner; deletedThreadId?: string }

/** Which of the turn's tokens the host asks Overlay Desktop to renew. The desktop app knows whom the turn belongs to. */
export type PrivateAccessKind = 'model' | 'tools'

export type PrivateIpcInbound =
  | { type: 'request'; id: number; request: PrivateRequest }
  | { type: 'renewed'; id: number; ok: true; token: string; expiresAt: number }
  /** `refused`: Overlay said no, which ends the turn. Otherwise it couldn't be asked. */
  | { type: 'renewed'; id: number; ok: false; refused: boolean; error: string }
export type PrivateIpcOutbound =
  | { type: 'ready'; protocolVersion: typeof PRIVATE_THREADS_PROTOCOL_VERSION; modelSources: typeof PRIVATE_MODEL_SOURCES; features?: string[] }
  | { type: 'response'; id: number; ok: true; result: unknown }
  | { type: 'response'; id: number; ok: false; error: string }
  | { type: 'event'; event: PrivateEvent }
  | { type: 'renew'; id: number; turnId: string; kind: PrivateAccessKind }
  | { type: 'cancelRenew'; id: number }
