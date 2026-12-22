'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { NeedsYouCard } from './NeedsYouCard'
import { useNeedsYou } from './use-needs-you'

/**
 * The page inside the desktop's floating card window: just the card, on a clear background. The window fits the
 * card's height and hides itself once nothing is left to show.
 */
export function NeedsYouPanel() {
  const desktop = useDesktopBridge()
  const needs = useNeedsYou()
  const ref = useRef<HTMLDivElement>(null)
  const [settling, setSettling] = useState(false)
  const canFloat = Boolean(desktop?.info.capabilities.includes('attention'))

  useLayoutEffect(() => {
    // The window is transparent: only the card is drawn.
    const targets = [document.documentElement, document.body, document.querySelector<HTMLElement>('[data-app-shell]')]
    for (const target of targets) target?.style.setProperty('background', 'transparent', 'important')
  }, [])

  useEffect(() => {
    if (!canFloat || !desktop) return
    return desktop.bridge.on('attention.reopen', () => needs.reopenAll())
  }, [canFloat, desktop, needs])

  useEffect(() => {
    if (!canFloat || !desktop || !needs.ready || settling) return
    if (needs.open.length === 0) void desktop.bridge.call('attention.hide', undefined).catch(() => {})
  }, [canFloat, desktop, needs.open.length, needs.ready, settling])

  useEffect(() => {
    const node = ref.current
    if (!canFloat || !desktop || !node) return
    const fit = () => {
      const height = Math.ceil(node.getBoundingClientRect().height)
      if (height > 0) void desktop.bridge.call('attention.fit', { height: Math.min(900, Math.max(80, height)) }).catch(() => {})
    }
    const observer = new ResizeObserver(fit)
    observer.observe(node)
    fit()
    return () => observer.disconnect()
  }, [canFloat, desktop])

  return (
    <div ref={ref} className="w-full">
      {needs.workspaceId && (needs.open.length > 0 || settling) ? (
        <NeedsYouCard floating items={needs.open} workspaceId={needs.workspaceId} onClose={needs.close} onSettling={setSettling}
          onOpen={(route) => { void desktop?.bridge.call('attention.open', { route }).catch(() => {}) }} />
      ) : null}
    </div>
  )
}
