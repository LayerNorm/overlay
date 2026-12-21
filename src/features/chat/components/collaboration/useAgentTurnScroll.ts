'use client'

import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import { roomMessageDomId, type RoomMessageRecord } from './room-message-view'

/** Space kept above a new turn: smaller than the gap under a day divider, so the divider scrolls fully out of view. */
const TURN_TOP_GAP = 4
const READER_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

/** Reserve only the space needed to start a new exchange at the viewport top. */
export function agentTurnSpacerHeight(viewportHeight: number, turnHeight: number) {
  return Math.max(0, viewportHeight - turnHeight)
}

/** What a floating header covers at the top of the list, which the list declares as its scroll padding. */
function floatingBarHeight(node: HTMLElement) {
  const styles = node.ownerDocument?.defaultView?.getComputedStyle(node)
  return Number.parseFloat(styles?.scrollPaddingTop ?? '') || 0
}

/** The parts of a message that turn scrolling reads. */
export type TurnScrollMessage = Pick<RoomMessageRecord,
  'id' | 'turnId' | 'authorKind' | 'threadRootMessageId' | 'delivery' | 'clientNonce'>

export function useAgentTurnScroll({ enabled, conversationId, messages, listRef }: {
  enabled: boolean
  conversationId: string
  messages: readonly TurnScrollMessage[]
  listRef: RefObject<HTMLDivElement | null>
}) {
  const spacerRef = useRef<HTMLDivElement>(null)
  const anchored = useRef(false)
  const turnRef = useRef<string | null>(null)
  const seenNonce = useRef<string | null>(null)
  /** Where the new turn was scrolled to, until the reader takes over. */
  const heldTop = useRef<number | null>(null)
  const release = useCallback(() => {
    anchored.current = false
    turnRef.current = null
    heldTop.current = null
    if (spacerRef.current) spacerRef.current.style.height = '0px'
  }, [])

  useLayoutEffect(() => {
    release()
    seenNonce.current = null
  }, [conversationId, enabled, release])

  useLayoutEffect(() => {
    if (!enabled) return
    const pending = messages.findLast(message => message.authorKind === 'human'
      && !message.threadRootMessageId && message.delivery === 'sending' && message.clientNonce)
    const isNewTurn = Boolean(pending && pending.clientNonce !== seenNonce.current)
    if (isNewTurn && pending) {
      seenNonce.current = pending.clientNonce ?? null
      turnRef.current = pending.turnId
      anchored.current = true
    }
    const message = messages.find(row => row.turnId === turnRef.current)
    const node = listRef.current
    const spacer = spacerRef.current
    // Found again each time, because a row's element is replaced when it starts or stops rendering.
    const findTarget = () => message && document.getElementById(roomMessageDomId(message.id))
    if (!anchored.current || !node || !spacer || !findTarget()) {
      if (anchored.current && !message) release()
      return
    }
    const resize = () => {
      const target = findTarget()
      if (!target) return null
      const top = target.getBoundingClientRect().top - node.getBoundingClientRect().top + node.scrollTop - TURN_TOP_GAP - floatingBarHeight(node)
      const turnHeight = node.scrollHeight - top - spacer.offsetHeight
      spacer.style.height = `${agentTurnSpacerHeight(node.clientHeight, turnHeight)}px`
      return top
    }
    const settle = (scrollToTurn: boolean) => {
      // When the turn shrinks, the browser pulls the list up to its new end before the spacer can grow.
      const pulledUp = heldTop.current !== null && node.scrollTop < heldTop.current - 1
        && node.scrollHeight - node.clientHeight - node.scrollTop < 1
      resize()
      if (!scrollToTurn && !pulledUp) return
      // The spacer moves a short, bottom-aligned transcript to the top, so measure again before scrolling.
      const top = resize()
      if (top === null) return
      node.scrollTop = top
      heldTop.current = top
    }
    settle(isNewTurn)
    const observer = new ResizeObserver(() => settle(false))
    observer.observe(node)
    if (spacer.parentElement) observer.observe(spacer.parentElement)
    const letGo = () => { heldTop.current = null }
    for (const event of READER_INPUT) node.addEventListener(event, letGo, { capture: true, passive: true })
    return () => {
      observer.disconnect()
      for (const event of READER_INPUT) node.removeEventListener(event, letGo, { capture: true })
    }
  }, [enabled, listRef, messages, release])

  return { anchored, spacerRef, release }
}
