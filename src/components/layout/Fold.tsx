'use client'

import { memo, useEffect, useState, type ReactNode } from 'react'

const CLOSE_MS = 280

/** Rows that are closing keep what they last showed, even if their data has already stopped loading. */
const Held = memo(function Held({ children }: { open: boolean; children: ReactNode }) {
  return <>{children}</>
}, (_, next) => !next.open)

const animates = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && !window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Content that opens and closes by growing and shrinking. Closed content is not in the page. */
export function Fold({ open, className = '', children }: { open: boolean; className?: string; children: ReactNode }) {
  const [closing, setClosing] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    setClosing(!open && animates())
  }
  useEffect(() => {
    if (!closing) return
    const timer = window.setTimeout(() => setClosing(false), CLOSE_MS)
    return () => window.clearTimeout(timer)
  }, [closing])
  if (!open && !closing) return null
  return (
    <div className={`fold ${className}`} data-open={open} inert={!open}>
      <div><Held open={open}>{children}</Held></div>
    </div>
  )
}
