import type { Id } from '../_generated/dataModel'
import type { QueryCtx } from '../_generated/server'
import {
  safeTextEnd,
  THREAD_LOOKUP_EXCERPT_CHARS,
  THREAD_SEARCH_PAGE_MATCHES,
  THREAD_SEARCH_QUERY_MAX_CHARS,
} from '../../src/shared/chat/thread-memory'
import { searchWords } from '../../src/shared/chat/search-text'

/** Enough to recognise a message in a list of results. */
const RESULT_EXCERPT_CHARS = 160

/** The part of a message around the first search word it contains, or its start. */
export function excerptAround(text: string, terms: readonly string[], chars = THREAD_LOOKUP_EXCERPT_CHARS): string {
  const lower = text.toLowerCase()
  const found = terms.map(term => lower.indexOf(term)).filter(index => index >= 0)
  const first = found.length ? Math.min(...found) : 0
  const start = safeTextEnd(text, Math.max(0, first - chars / 4))
  return text.slice(start, safeTextEnd(text, Math.min(text.length, start + chars)))
}

export { searchWords }

/** The index also returns text with only some of the words; a search shows only text that has them all. */
export function hasEveryWord(text: string, terms: readonly string[]): boolean {
  const lower = text.toLowerCase()
  return terms.every(term => lower.includes(term))
}

/**
 * Finds messages in one conversation, its reply threads included, best match first. A page can hold fewer matches than
 * asked for, or none, and still have more after it: deleted messages, and ones without every word, are left out after
 * the search.
 * Call only after the conversation's access check.
 */
export async function searchThread(ctx: QueryCtx, conversationId: Id<'conversations'>, input: { query: string; cursor: string | null }) {
  const words = input.query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_CHARS)
  const terms = searchWords(words)
  if (!terms.length) return { matches: [], cursor: null }
  const page = await ctx.db.query('conversationMessages')
    .withSearchIndex('search_content', q => q.search('content', words).eq('conversationId', conversationId))
    .paginate({ cursor: input.cursor, numItems: THREAD_SEARCH_PAGE_MATCHES })
  return {
    matches: page.page.filter(message => message.deletedAt === undefined && message.status !== 'generating'
      && hasEveryWord(message.content, terms)).map(message => ({
      messageId: message._id,
      turnId: message.turnId,
      role: message.role,
      authorPrincipalId: message.authorPrincipalId ?? null,
      authorName: message.importedAuthorName ?? null,
      createdAt: message.createdAt,
      excerpt: excerptAround(message.content, terms, RESULT_EXCERPT_CHARS),
    })),
    cursor: page.isDone ? null : page.continueCursor,
  }
}
