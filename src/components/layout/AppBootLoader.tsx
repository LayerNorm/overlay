'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BrandLockup } from '@/components/brand/BrandLockup'

const LEAVE_MS = 360

/**
 * The boot screen. Several gates render it one after another while the app starts, so it holds still: no entrance and
 * no changing text, and its animations follow the page's clock, so one copy replacing another can't be seen. The last
 * gate keeps its copy over the app and fades it out (`leaving`).
 */
export function AppBootLoader({ leaving = false, onLeft }: { leaving?: boolean; onLeft?(): void }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (leaving) return
    for (const animation of ref.current?.getAnimations?.({ subtree: true }) ?? []) animation.startTime = 0
  }, [leaving])

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => onLeft?.(), LEAVE_MS)
    return () => window.clearTimeout(timer)
  }, [leaving, onLeft])

  return (
    <div ref={ref} data-leaving={leaving || undefined} aria-hidden={leaving || undefined}
      className="app-boot fixed inset-0 z-[200] flex flex-col items-center justify-center overflow-hidden bg-background text-foreground">
      <div role="status" aria-label="Loading Overlay"><BrandLockup className="app-brand-loader-lockup" motion="look" /></div>
      <p className="app-boot-slow mt-[30px] min-h-[21px] text-sm text-muted">Opening your workspace&hellip;</p>
    </div>
  )
}

/** The boot screen while `active`, then the same screen fading away over what it covered. */
export function BootCover({ active }: { active: boolean }) {
  const [covered, setCovered] = useState(active)
  if (active && !covered) setCovered(true)
  const uncover = useCallback(() => setCovered(false), [])
  return active || covered ? <AppBootLoader leaving={!active} onLeft={uncover} /> : null
}
