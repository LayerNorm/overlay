import { useState, type ReactNode } from 'react'

/**
 * Opens and closes its content by height. Closed content is taken out once it has folded away, so a long reply's hidden work
 * costs nothing. What is open when it first renders is simply there, unless it `enter`s.
 */
export function Fold({ open, enter = false, children }: {
  open: boolean
  /** This just arrived on screen, so it opens instead of appearing. Read when it mounts. */
  enter?: boolean
  children: ReactNode
}) {
  const [mounted, setMounted] = useState(open)
  const [wasClosed, setWasClosed] = useState(!open || enter)
  if (open && !mounted) setMounted(true)
  if (!open && !wasClosed) setWasClosed(true)
  if (!mounted) return null
  return (
    <div
      className="reply-fold"
      data-open={open}
      data-enter={wasClosed || undefined}
      inert={!open}
      onTransitionEnd={(event) => { if (!open && event.target === event.currentTarget && event.propertyName === 'grid-template-rows') setMounted(false) }}
    >
      <div>{children}</div>
    </div>
  )
}
