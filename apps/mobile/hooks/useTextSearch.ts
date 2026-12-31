import { useEffect, useState } from 'react'
import type { FunctionReturnType } from 'convex/server'
import { searchWords } from '../../../src/shared/chat/search-text'
import { api, queryConvex } from '../services/convexClient'

/** Pages of messages one search reads. Each is small, and a search for words said everywhere stops here. */
const MAX_PAGES = { mine: 8, shared: 12 } as const

type Source = keyof typeof MAX_PAGES
type MessagePage = FunctionReturnType<typeof api.search.text.messages>
/** `you` is a message this person wrote. */
export type MessageMatch = MessagePage['matches'][number] & { you: boolean }
export type ThreadMatch = FunctionReturnType<typeof api.search.text.threads>[number]
export type FileMatch = FunctionReturnType<typeof api.search.text.files>[number]

type Found = { workspaceId: string; words: string; messages: MessageMatch[]; threads: ThreadMatch[]; files: FileMatch[]; done: boolean; failed: boolean }

/** The same message can come from both sources; the one that knows this person wrote it wins. */
export function mergeMessages(known: readonly MessageMatch[], more: readonly MessageMatch[]): MessageMatch[] {
  const byId = new Map(known.map((match) => [match.messageId, match]))
  for (const match of more) if (!byId.has(match.messageId) || match.you) byId.set(match.messageId, match)
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
}

/**
 * What is said in threads, chats and files, and threads by title. Results arrive in parts, so the first show at once.
 * A part that fails leaves the rest. While someone is still typing, what was found stays if it still has the words.
 */
export function useTextSearch(workspaceId: string | null, words: string) {
  const [found, setFound] = useState<Found | null>(null)
  useEffect(() => {
    if (!workspaceId || !words) return
    let live = true
    const empty: Found = { workspaceId, words, messages: [], threads: [], files: [], done: false, failed: false }
    const add = (change: (current: Found) => Partial<Found>) => {
      if (live) setFound((current) => {
        const base = current?.workspaceId === workspaceId && current.words === words ? current : empty
        return { ...base, ...change(base) }
      })
    }
    const args = { workspaceId, query: words }
    const readMessages = async (source: Source) => {
      let cursor: string | null = null
      for (let page = 0; page < MAX_PAGES[source] && live; page += 1) {
        const result: MessagePage = await queryConvex(api.search.text.messages, { ...args, source, cursor })
        const matches = result.matches.map((match) => ({ ...match, you: source === 'mine' && match.role === 'user' }))
        if (matches.length) add((current) => ({ messages: mergeMessages(current.messages, matches) }))
        cursor = result.cursor
        if (!cursor) return
      }
    }
    void Promise.allSettled([
      queryConvex(api.search.text.threads, args).then((threads) => add(() => ({ threads }))),
      queryConvex(api.search.text.files, args).then((files) => add(() => ({ files }))),
      readMessages('mine'),
      readMessages('shared'),
    ]).then((parts) => add(() => ({ done: true, failed: parts.some((part) => part.status === 'rejected') })))
    return () => { live = false }
  }, [workspaceId, words])
  if (!words || found?.workspaceId !== workspaceId) return { messages: [], threads: [], files: [], searching: Boolean(words && workspaceId), failed: false }
  if (found.words === words) return { ...found, searching: !found.done }
  const terms = searchWords(words)
  const still = (text: string) => terms.every((term) => text.toLowerCase().includes(term))
  return {
    messages: found.messages.filter((match) => still(match.excerpt)),
    threads: found.threads.filter((thread) => still(thread.title)),
    files: found.files.filter((file) => still(file.excerpt)),
    searching: true, failed: false,
  }
}
