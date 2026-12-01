'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { UIMessage } from 'ai'
import { createRoomScrollIntent } from '../collaboration/room-message-view'
import { useAgentTurnScroll, type TurnScrollMessage } from '../collaboration/useAgentTurnScroll'
import { useTranscriptHasContentBelow } from '../collaboration/useTranscriptHasContentBelow'

const READER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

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
  const [intent] = useState(createRoomScrollIntent)
  const jump = useRef<symbol | null>(null)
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
      if (intent.followsLatest() && !anchored.current) node.scrollTop = node.scrollHeight
    }
    follow()
    const observer = new ResizeObserver(follow)
    observer.observe(node)
    observer.observe(content)
    return () => observer.disconnect()
  }, [anchored, intent, threadId])

  // After a jump near the end, the list follows it again only once the reader scrolls there.
  useEffect(() => {
    const node = listRef.current
    if (!node) return
    for (const type of READER_INPUT) node.addEventListener(type, intent.onUserInput, { capture: true, passive: true })
    return () => {
      for (const type of READER_INPUT) node.removeEventListener(type, intent.onUserInput, { capture: true })
    }
  }, [intent])

  const onScroll = useCallback(() => {
    const node = listRef.current
    if (!node || jump.current) return
    intent.onScroll(!anchored.current && node.scrollHeight - node.scrollTop - node.clientHeight <= 96)
    onScrolled()
  }, [anchored, intent, onScrolled])

  /** Stops following the end or holding a sent message, so only the jump moves the reader. Returns how to end it. */
  const startJump = useCallback(() => {
    const started = Symbol('jump')
    jump.current = started
    release()
    intent.navigate(false)
    return () => {
      if (jump.current !== started) return
      jump.current = null
      onScrolled()
    }
  }, [intent, onScrolled, release])
  const isJumping = useCallback(() => jump.current !== null, [])

  const jumpToLatest = useCallback(() => {
    const node = listRef.current
    if (!node) return
    release()
    jump.current = null
    intent.navigate(true)
    node.scrollTop = node.scrollHeight
  }, [intent, release])

  const isFollowing = useCallback(() => intent.followsLatest() || anchored.current, [anchored, intent])

  return { listRef, spacerRef, hasContentBelow, isFollowing, onScroll, jumpToLatest, startJump, isJumping }
}
