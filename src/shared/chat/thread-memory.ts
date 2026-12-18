/**
 * What a cloud agent remembers of its thread (internal/develop/thread-memory.md): a saved summary of older messages, then
 * the newest messages that fit the model's context window, and tools to look up the originals. Nothing here limits how
 * long a thread may be. Each limit bounds one read, one tool result or one summary call, and names its reason.
 */

/** Advertised by `platform/uiSettings`, so web released before Convex keeps its old reads until the backend is ready. */
export const THREAD_MEMORY_REVISION = 'thread-memory-v1' as const

/** Platform: a Convex query reads at most 16 MiB. A page stops here, and one more document (at most 1 MiB) still fits. */
export const THREAD_READ_MAX_BYTES = 4 * 1024 * 1024
/** Performance: rows read per page. A page also stops at `THREAD_READ_MAX_BYTES`. */
export const THREAD_READ_MAX_ROWS = 200
/**
 * Performance: pages one turn may read, so a window holding tens of thousands of tiny messages cannot hold up the reply.
 * Older messages are still covered by the summary and the lookup tools.
 */
export const THREAD_TURN_MAX_PAGES = 20
/** Platform: the longest text read from one message at a time. The lookup tools page through the rest. */
export const THREAD_MESSAGE_MAX_CHARS = 1_000_000

/** Spending: source text in one summary call, and how many calls one turn may start. Later turns continue. */
export const THREAD_SUMMARY_BATCH_MAX_TOKENS = 100_000
export const THREAD_SUMMARY_MAX_BATCHES = 3
/** Security: the longest summary Convex stores, whatever a model returns. */
export const THREAD_SUMMARY_MAX_CHARS = 32_000
/** How long one writer owns a batch. After a failure this is also how long before the next attempt spends again. */
export const THREAD_SUMMARY_CLAIM_MS = 5 * 60_000

/** Context: what one lookup result may add to the prompt. Every result has a cursor or an offset to continue from. */
export const THREAD_LOOKUP_PAGE_MESSAGES = 40
export const THREAD_LOOKUP_PAGE_CHARS = 24_000
export const THREAD_LOOKUP_EXCERPT_CHARS = 2_000
export const THREAD_LOOKUP_MESSAGE_CHARS = 16_000
export const THREAD_SEARCH_PAGE_MATCHES = 10
export const THREAD_SEARCH_QUERY_MAX_CHARS = 300

export const SEARCH_THREAD_HISTORY_TOOL = 'search_thread_history'
export const READ_THREAD_HISTORY_TOOL = 'read_thread_history'

/**
 * One message's exact place in its thread. `createdAt` alone can repeat (branches copy it), so Convex's own creation
 * time breaks the tie, in the same order the index uses.
 */
export type ThreadPosition = { createdAt: number; creationTime: number }

export function compareThreadPositions(left: ThreadPosition, right: ThreadPosition): number {
  return left.createdAt - right.createdAt || left.creationTime - right.creationTime
}

export type ThreadHistoryRow = {
  id: string
  position: ThreadPosition
  role: 'user' | 'assistant'
  turnId: string
  content: string
  authorKind?: 'human' | 'agent' | 'model' | 'system'
  authorPrincipalId?: string
  modelId?: string
  variantIndex?: number
  status?: 'generating' | 'completed' | 'error'
  /** The files attached to the message, such as images. */
  files?: Array<{ url: string; mediaType: string; filename?: string }>
}

export type ThreadHistoryPage = {
  /** Newest first, without deleted messages. */
  rows: ThreadHistoryRow[]
  /** Read older messages before this position; null at the start of the thread. */
  next: ThreadPosition | null
  /** Rows read from the database for this page, including ones left out. */
  rowsRead: number
  /** On the newest page only. */
  summary?: { text: string; through: ThreadPosition } | null
  /** On the newest page only: another writer is summarizing this thread now, or failed moments ago. */
  summaryClaimed?: boolean
}

export type ThreadSummaryBatch = {
  previousSummary: string
  /** Oldest first. Empty when every message in the range was deleted or left out; the boundary has already moved. */
  rows: ThreadHistoryRow[]
  /** Whether more messages remain before the requested cut. */
  more: boolean
}

/** Cuts text without splitting a surrogate pair. */
export function safeTextEnd(text: string, end: number): number {
  const last = text.charCodeAt(end - 1)
  return end < text.length && last >= 0xd800 && last <= 0xdbff ? end - 1 : end
}

/** The start and end of a long text, with `marker` where the middle was left out. */
export function clipText(text: string, maxChars: number, marker: string): string {
  if (text.length <= maxChars) return text
  const room = Math.max(0, maxChars - marker.length - 4)
  const head = safeTextEnd(text, Math.ceil(room * 0.7))
  const tail = text.slice(text.length - Math.floor(room * 0.3)).replace(/^[\udc00-\udfff]/, '')
  return `${text.slice(0, head)}\n\n${marker}\n\n${tail}`
}

/**
 * A cautious token estimate. The harness's four characters a token suits English, but undercounts code and can be four
 * times too low for Chinese, Japanese or Korean. That would overflow the window once history fills it.
 */
export function estimateTextTokens(text: string): number {
  let ascii = 0
  for (let index = 0; index < text.length; index += 1) if (text.charCodeAt(index) < 128) ascii += 1
  return Math.ceil(ascii / 3.5 + (text.length - ascii) * 1.25)
}

/** The longest start and end of `text` that fits in `maxTokens`, with `marker` between them. */
export function clipToTokens(text: string, maxTokens: number, marker: string): string {
  let clipped = text
  let chars = text.length
  while (estimateTextTokens(clipped) > maxTokens && chars > marker.length + 4) {
    chars = Math.max(marker.length + 4, Math.floor(Math.min(chars * 0.9, (clipped.length * maxTokens) / estimateTextTokens(clipped))))
    clipped = clipText(text, chars, marker)
  }
  return clipped
}

/**
 * A separate summary for each context that reads separately: the main timeline, each reply thread, and, in a personal
 * chat, each model whose replies that context keeps. `main` scopes all start with `main`, which invalidation relies on.
 */
export function threadSummaryScopeKey(scope: { threadRootMessageId?: string; replyModelId?: string }): string {
  if (scope.threadRootMessageId) return `thread:${scope.threadRootMessageId}`
  return scope.replyModelId ? `main:${scope.replyModelId}` : 'main'
}
