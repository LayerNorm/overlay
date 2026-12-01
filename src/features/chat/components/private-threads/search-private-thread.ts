import type { DesktopBridge, Results } from '@overlay/desktop-bridge'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'

export type PrivateThreadSearch = Results['localThreads.search']

/**
 * Searches what the person and the agent said in one private thread, on this computer. Every word must match whole, in
 * any order and any case; the newest message comes first. `bridge` comes from `useLocalThreadPages`, because older
 * desktop apps can't search. Pass a result's `messageId` to `openMessage`.
 *
 * While `complete` is false, older messages are still being indexed and these aren't all the results. Show that, and
 * ask again in a moment with `next` as `after`, even if this page had no results.
 */
export async function searchPrivateThread(
  { bridge, owner, threadId }: { bridge: DesktopBridge; owner: LocalThreadOwner; threadId: string },
  words: string,
  after?: string | null,
): Promise<PrivateThreadSearch> {
  if (!words.trim()) return { results: [], next: null, complete: true }
  return await bridge.call('localThreads.search', { owner, threadId, words, ...(after ? { after } : {}) })
}
