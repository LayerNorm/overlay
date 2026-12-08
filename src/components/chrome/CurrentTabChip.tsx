'use client'

import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { Globe, X } from 'lucide-react'
import { Button, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@overlay/ui/primitives'
import type { CurrentTab } from '@/shared/chat/current-tab'
import { readCurrentChromePage } from './chrome-extension'
import {
  isCurrentTabSharingOn, isTabRemoved, removeTab, setShownTab, shareableTab, subscribeCurrentTab,
} from './current-tab-store'
import { useChromeExtensionFrame } from './useChromeExtensionFrame'

const CHECK_MS = 1_000

/** Whether the person shares the tab they are on. On unless they turned it off in Settings → Browser. */
export function useCurrentTabSharing(): boolean {
  return useSyncExternalStore(subscribeCurrentTab, isCurrentTabSharingOn, () => false)
}

/** The tab beside the side panel, checked while the panel is visible: the extension answers but never pushes. */
function useCurrentTab(active: boolean): CurrentTab | null {
  const [tab, setTab] = useState<CurrentTab | null>(null)
  useEffect(() => {
    if (!active) return
    let live = true
    let asking = false
    const check = async () => {
      if (asking || document.visibilityState !== 'visible') return
      asking = true
      const next = await readCurrentChromePage().then(({ page }) => shareableTab(page, window.location.origin), () => null)
      asking = false
      if (live) setTab((current) => current?.url === next?.url && current?.title === next?.title ? current : next)
    }
    void check()
    const timer = window.setInterval(() => void check(), CHECK_MS)
    return () => {
      live = false
      window.clearInterval(timer)
      setTab(null)
    }
  }, [active])
  return active ? tab : null
}

/**
 * Shows the tab that will go with the next message. While this is not on screen, no tab is shared. Its title stays out
 * of labels, which error reports can record, and `ph-no-capture` keeps it out of any analytics recording.
 */
export function CurrentTabChip({ scope }: { scope: string }) {
  const inSidePanel = useChromeExtensionFrame()
  const sharing = useCurrentTabSharing()
  const removed = useSyncExternalStore(subscribeCurrentTab, () => isTabRemoved(scope), () => false)
  const tab = useCurrentTab(inSidePanel && sharing && !removed)
  useLayoutEffect(() => {
    setShownTab(scope, tab)
    return () => setShownTab(scope, null)
  }, [scope, tab])
  if (!tab) return null
  return (
    <div className="ph-no-capture mb-2 flex min-w-0">
      <div className="flex h-7 min-w-0 items-center gap-1.5 rounded-full bg-(--surface-subtle) pl-2.5 pr-1 text-xs text-(--foreground)">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              {/* Focusable, so the full address can be checked without a mouse. */}
              <span tabIndex={0} data-current-tab className="flex min-w-0 items-center gap-1.5 rounded-sm">
                <Globe size={12} strokeWidth={1.75} className="shrink-0 text-(--muted)" aria-hidden />
                <span className="min-w-0 truncate font-medium">{tab.title}</span>
                <span className="max-w-[45%] shrink-0 truncate text-(--muted-light)">{new URL(tab.url).host.replace(/^www\./, '')}</span>
              </span>
            </TooltipTrigger>
            {/* Not a `title`: that tooltip can run off a narrow panel and cannot break a long address. */}
            <TooltipContent side="top" align="start" collisionPadding={8} className="ph-no-capture text-left">
              <div className="max-h-[min(50vh,20rem)] overflow-y-auto [overflow-wrap:anywhere]">
                <p>Shared with your message:</p>
                <p className="text-(--foreground)">{tab.title}</p>
                <p>{tab.url}</p>
              </div>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <Button
          variant="ghost"
          size="icon"
          type="button"
          aria-label="Don’t share this tab"
          className="h-5 w-5 shrink-0 rounded-full p-0 text-(--muted) hover:bg-(--border) hover:text-(--foreground)"
          onClick={() => removeTab(scope)}
        >
          <X size={11} strokeWidth={2} />
        </Button>
      </div>
    </div>
  )
}
