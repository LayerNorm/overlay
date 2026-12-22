import type { ReactNode } from 'react'

/** A round glass button of a floating header, for a ghost Button. */
export const FLOATING_BUTTON = 'floating-glass size-[38px] shrink-0 rounded-full p-0 text-(--foreground)'

/** How far a scrolling list starts below the top so its first line clears the floating bar. */
export const FLOATING_BAR_INSET = 'pt-[68px] sm:pt-[68px] scroll-pt-[60px]'

/**
 * A bar that floats over what scrolls under it: the text blurs out toward the top edge and only the buttons and the
 * middle (a pill or title) are solid. Clicks between them reach the page.
 */
export function FloatingBar({ left, right, children, veil = true, flow = false, ...slot }: {
  left?: ReactNode
  right?: ReactNode
  children?: ReactNode
  /** Off while nothing is scrolled under the bar. */
  veil?: boolean
  /** Sits above what it heads instead of over it, for a page that fills its panel. */
  flow?: boolean
  'data-slot'?: string
}) {
  return (
    <header {...slot} className={flow ? 'shrink-0' : 'pointer-events-none absolute inset-x-0 top-0 z-10'}>
      {flow ? null : <div aria-hidden className={`floating-veil transition-opacity duration-150 ${veil ? '' : 'opacity-0'}`} />}
      <div className="relative grid grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-2.5 p-3 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
        <div className="flex h-10 items-center gap-2">{left}</div>
        <div className="flex min-w-0 justify-center">{children}</div>
        <div className="flex items-center justify-end">{right ? <div className="screen-bar-group">{right}</div> : null}</div>
      </div>
    </header>
  )
}
