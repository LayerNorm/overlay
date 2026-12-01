'use client'

import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { UIMessage } from 'ai'
import { useAgentTurnScroll, type TurnScrollMessage } from '../collaboration/useAgentTurnScroll'
import { useTranscriptHasContentBelow } from '../collaboration/useTranscriptHasContentBelow'

/**
 * Scrolls a private thread like a synced agent thread: it opens at the end, a sent message moves to the top with its
 * reply below, and a streaming reply never pulls the reader away. Jump to latest goes back to following the end.
 */
export function usePrivateThreadScroll({ threadId, messages, sending, onScrolled }: {
  threadId: string
  /** The newest messages, ending with the thread's last one. */
  messages: readonly UIMessage[]
  /** The last message was just sent and its reply hasn't started. */
  sending: boolean
  onScrolled(): void
}) {
  const listRef = useRef<HTMLDivElement | null>(null)
  const following = useRef(true)
  const turnMessages = useMemo<TurnScrollMessage[]>(() => messages.map((message, index) => ({
    id: message.id,
    turnId: message.id,
    authorKind: message.role === 'user' ? 'human' : 'agent',
    ...(sending && message.role === 'user' && index === messages.length - 1
      ? { delivery: 'sending' as const, clientNonce: message.id }
      : {}),
  })), [messages, sending])
  const { anchored, spacerRef, release } = useAgentTurnScroll({
    enabled: true, conversationId: threadId, messages: turnMessages, listRef,
  })
  const hasContentBelow = useTranscriptHasContentBelow(listRef, spacerRef)

  useLayoutEffect(() => {
    const node = listRef.current
    const content = node?.firstElementChild
    if (!node || !content) return
    const follow = () => {
      if (following.current && !anchored.current) node.scrollTop = node.scrollHeight
    }
    follow()
    const observer = new ResizeObserver(follow)
    observer.observe(node)
    observer.observe(content)
    return () => observer.disconnect()
  }, [anchored, threadId])

  const onScroll = useCallback(() => {
    const node = listRef.current
    if (node) following.current = !anchored.current && node.scrollHeight - node.scrollTop - node.clientHeight <= 96
    onScrolled()
  }, [anchored, onScrolled])

  const jumpToLatest = useCallback(() => {
    const node = listRef.current
    if (!node) return
    release()
    following.current = true
    node.scrollTop = node.scrollHeight
  }, [release])

  const isFollowing = useCallback(() => following.current || anchored.current, [anchored])

  return { listRef, spacerRef, hasContentBelow, isFollowing, onScroll, jumpToLatest }
}
