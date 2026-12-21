'use client'

import { Component, useEffect, useRef, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@overlay/ui/primitives'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { needsYouKey } from '@/shared/attention/needs-you'
import { NeedsYouCard } from './NeedsYouCard'
import { useNeedsYou } from './use-needs-you'

/** The card is extra: if its data cannot load, the page around it carries on without it. */
export class NeedsYouBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

/**
 * Brings what needs the person to them, wherever they are. In a browser the card docks in the bottom-right corner of
 * every app page, above the message box where the two would overlap; what the person closed for later stays one click
 * away as "N waiting". In the desktop app it floats over every app instead, in its own window, with a count in the menu
 * bar; this (main) window only tells that window when something new arrives.
 */
export function NeedsYouHost() {
  const desktop = useDesktopBridge()
  const router = useRouter()
  const needs = useNeedsYou()
  const floating = Boolean(desktop?.info.capabilities.includes('attention'))
  const panel = desktop?.info.surface === 'panel'
  const announced = useRef<{ workspaceId: string | null; keys: Set<string> } | null>(null)

  useEffect(() => {
    if (!floating || panel || !desktop || !needs.ready) return
    void desktop.bridge.call('attention.setCount', { count: Math.min(999, needs.items.length) }).catch(() => {})
    const previous = announced.current?.workspaceId === needs.workspaceId ? announced.current.keys : new Set<string>()
    if (needs.open.some(item => !previous.has(needsYouKey(item)))) {
      void desktop.bridge.call('attention.show', undefined).catch(() => {})
    }
    announced.current = { workspaceId: needs.workspaceId, keys: new Set(needs.items.map(needsYouKey)) }
  }, [desktop, floating, needs.items, needs.open, needs.ready, needs.workspaceId, panel])

  if (floating || panel || !needs.workspaceId || needs.items.length === 0) return null
  if (needs.open.length === 0) {
    return (
      <Button variant="secondary" size="sm" onClick={needs.reopenAll}
        className="fixed right-4 bottom-4 z-40 rounded-full shadow-md max-xl:bottom-28 max-sm:right-2">
        {needs.items.length} waiting
      </Button>
    )
  }
  return (
    <div className="fixed right-4 bottom-4 z-50 w-[min(400px,calc(100vw-32px))] max-[1700px]:bottom-28 max-sm:right-2 max-sm:w-[calc(100vw-16px)]">
      <NeedsYouCard items={needs.open} workspaceId={needs.workspaceId} onClose={needs.close} onOpen={(route) => router.push(route)} />
    </div>
  )
}
