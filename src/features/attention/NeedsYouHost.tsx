'use client'

import { Component, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { X } from 'lucide-react'
import { Button, toast } from '@overlay/ui/primitives'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { publishNeedsYou } from '@/hooks/use-needs-you-count'
import { needsYouKey } from '@/shared/attention/needs-you'
import { flyToWork } from './fly-to-work'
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
 * every app page. It folds into "N waiting" when the person starts typing elsewhere, so it never sits on a message being
 * written. Closing the card or the count puts both away until the person brings them back from Work. In the desktop app it
 * floats over every app instead, in its own window, with a count in the menu bar; this (main) window only tells that window
 * when something new arrives.
 */
export function NeedsYouHost() {
  const desktop = useDesktopBridge()
  const router = useRouter()
  const needs = useNeedsYou()
  const { capabilities } = useOverlayCapabilities()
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
    announced.current = { workspaceId: needs.workspaceId, keys: new Set(needs.open.map(needsYouKey)) }
  }, [desktop, floating, needs.items, needs.open, needs.ready, needs.workspaceId, panel])

  const newest = needs.items.reduce((latest, item) => Math.max(latest, item.requestedAt), 0)
  // Where the card would cover the message box, it stays a count until it is opened.
  const [foldedAt, setFoldedAt] = useState(() => (typeof window !== 'undefined' && window.matchMedia('(max-width: 1179px)').matches ? Infinity : 0))
  const dock = useRef<HTMLDivElement>(null)

  const waiting = needs.items.length
  const away = floating ? needs.open.length === 0 : needs.hidden
  const { reopenAll } = needs
  useEffect(() => {
    publishNeedsYou({
      count: waiting,
      away,
      reopen: () => {
        setFoldedAt(0)
        reopenAll()
        if (floating) void desktop?.bridge.call('attention.show', undefined).catch(() => {})
      },
    })
    return () => publishNeedsYou(null)
  }, [away, desktop, floating, reopenAll, waiting])

  useEffect(() => {
    if (floating || panel) return
    const fold = (event: Event) => {
      if (event.target instanceof Node && !dock.current?.contains(event.target)) setFoldedAt(newest)
    }
    document.addEventListener('input', fold)
    return () => document.removeEventListener('input', fold)
  }, [floating, newest, panel])

  // An answered card stays long enough to say so, even when it was the last one.
  const [settling, setSettling] = useState(false)

  if (floating || panel || !needs.workspaceId || ((waiting === 0 || needs.hidden) && !settling)) return null
  // Something newer than what was folded opens the card again.
  const open = settling || (needs.open.length > 0 && newest > foldedAt)
  // Without Work there is nowhere to bring it back from, so closing only folds the card.
  const canClose = Boolean(capabilities.work)
  const close = () => {
    const from = dock.current?.getBoundingClientRect()
    needs.hide()
    if (from) flyToWork(from, `${waiting} waiting`)
    toast('Closed. Find it on Work.')
  }
  return (
    <div ref={dock} className="needs-you-dock" data-open={open}>
      {open ? (
        <div key="card" className="needs-you-pop w-[min(380px,calc(100vw-24px))]">
          <NeedsYouCard items={needs.open} workspaceId={needs.workspaceId} closeLabel={canClose ? 'Close' : undefined} onClose={canClose ? close : needs.close} onSettling={setSettling} onOpen={(route) => router.push(route)} />
        </div>
      ) : (
        <div key="count" className="needs-you needs-you-count needs-you-pop">
          <Button variant="ghost" size="sm" onClick={() => { setFoldedAt(0); needs.reopenAll() }} className={`h-[30px] gap-2 rounded-full pl-3 text-xs ${canClose ? 'pr-1.5' : 'pr-3'}`}>
            <span aria-hidden className="size-1.5 rounded-full bg-amber-500" />{waiting} waiting
          </Button>
          {canClose ? <Button variant="ghost" size="icon-sm" aria-label="Close" title="Close" onClick={close} className="mr-[3px] size-6 rounded-full text-(--muted)"><X size={13} /></Button> : null}
        </div>
      )}
    </div>
  )
}
