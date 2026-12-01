'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { UIMessage } from 'ai'
import type { DesktopBridge, LocalThreadShortened } from '@overlay/desktop-bridge'
import { toast } from '@overlay/ui/primitives'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { loadMorePieces, noteShortened, notLoaded, shortenedParts, type ShortenedMessage } from './shortened-messages'

/** The large messages among those loaded, and how to load more of each. */
export function useShortenedMessages({ bridge, owner, threadId, reread }: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  threadId: string
  /** Reads a message's page again, because it changed on the computer. */
  reread(messageId: string): Promise<void>
}, initial: { messages: readonly UIMessage[]; shortened?: readonly LocalThreadShortened[] }) {
  const [known, setKnown] = useState<ReadonlyMap<string, ShortenedMessage>>(() => noteShortened(new Map(), initial.messages, initial.shortened))
  const latest = useRef(known)
  useEffect(() => { latest.current = known }, [known])
  const [loading, setLoading] = useState<string | null>(null)
  const busy = useRef(false)
  // The same object until more loads, so a row doesn't render again for nothing.
  const [shown] = useState(() => new WeakMap<ShortenedMessage, UIMessage>())

  const note = useCallback((messages: readonly UIMessage[], shortened?: readonly LocalThreadShortened[]) => {
    setKnown(current => noteShortened(current, messages, shortened))
  }, [])
  /** Forgets messages that are no longer loaded. */
  const keep = useCallback((isLoaded: (messageId: string) => boolean) => {
    setKnown(current => [...current.keys()].every(isLoaded) ? current : new Map([...current].filter(([id]) => isLoaded(id))))
  }, [])

  const loadMore = useCallback(async (messageId: string) => {
    const message = latest.current.get(messageId)
    if (!message || busy.current) return
    busy.current = true
    setLoading(messageId)
    try {
      const more = await loadMorePieces({ bridge, owner, threadId }, message)
      if (more) setKnown(current => current.get(messageId) === message ? new Map(current).set(messageId, more) : current)
      else await reread(messageId)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Couldn’t load more of this message.')
    } finally {
      busy.current = false
      setLoading(null)
    }
  }, [bridge, owner, reread, threadId])

  /** The message as loaded so far. One that isn't shortened is returned as it is. */
  const view = (message: UIMessage): UIMessage => {
    const short = known.get(message.id)
    if (!short) return message
    const cached = shown.get(short)
    if (cached) return cached
    const next = { ...message, parts: shortenedParts(short) }
    shown.set(short, next)
    return next
  }
  /** What is left of a message and at which end, or null when all of it is loaded. */
  const rest = (messageId: string): { bytes: number; before: boolean } | null => {
    const short = known.get(messageId)
    const bytes = short ? notLoaded(short) : 0
    return short && (short.older !== null || short.newer !== null || short.pieces.some(piece => piece.large))
      ? { bytes, before: short.older !== null } : null
  }
  return { note, keep, loadMore, loading, view, rest }
}
