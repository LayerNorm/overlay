'use client'

import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { cn } from '@overlay/ui'
import { Button } from '@overlay/ui/primitives'
import { OverlayMark } from '@/components/brand/OverlayMark'
import styles from './stage.module.css'

/** How far the eyes move, in the mark's own units, and how close the pointer must be for the full distance. */
const REACH = 70
const NEAR = 220

/** The Overlay mark, looking at the pointer. It stays put while the question under it changes. */
function StageMark() {
  const mark = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const look = (event: PointerEvent) => {
      const eyes = mark.current?.querySelector<SVGGElement>('.brand-eyes')
      if (!mark.current || !eyes) return
      const box = mark.current.getBoundingClientRect()
      const x = event.clientX - box.left - box.width / 2, y = event.clientY - box.top - box.height / 2
      const distance = Math.hypot(x, y) || 1, reach = Math.min(1, distance / NEAR) * REACH
      eyes.style.translate = `${(x / distance) * reach}px ${(y / distance) * reach}px`
    }
    document.addEventListener('pointermove', look)
    return () => document.removeEventListener('pointermove', look)
  }, [])
  return <div ref={mark} className={styles.mark}><OverlayMark size={72} motion="blink" /></div>
}

export function Stage({ onBack, backDisabled = false, progress, end, children }: {
  onBack?: () => void
  backDisabled?: boolean
  /** Which step of how many, as bars. */
  progress?: { step: number; of: number }
  /** Top right. */
  end?: ReactNode
  children: ReactNode
}) {
  return (
    <div className={styles.body}>
      <div className={styles.top}>
        <span>{onBack ? <Button variant="ghost" size="icon" className={styles.back} aria-label="Back" disabled={backDisabled} onClick={onBack}><ArrowLeft size={17} /></Button> : null}</span>
        {progress ? <span className={styles.progress} role="img" aria-label={`Step ${progress.step + 1} of ${progress.of}`}>
          {Array.from({ length: progress.of }, (_, index) => <i key={index} data-done={index <= progress.step} />)}
        </span> : <span />}
        <span>{end}</span>
      </div>
      <div className={styles.center}>
        <StageMark />
        {children}
      </div>
    </div>
  )
}

/** One question. Give each a `key`, so a new one enters and is read out. */
export function StageScreen({ title, subtitle, wide = false, error, footer, children }: {
  title: ReactNode
  subtitle?: ReactNode
  wide?: boolean
  error?: string | null
  footer?: ReactNode
  children?: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // A field that takes focus itself keeps it.
    const screen = heading.current?.parentElement
    if (screen && !screen.contains(document.activeElement)) heading.current?.focus({ preventScroll: true })
  }, [])
  return (
    <div className={styles.screen}>
      <h1 ref={heading} tabIndex={-1} className={cn('font-serif', styles.title)}>{title}</h1>
      {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
      <div className={styles.answer} data-wide={wide}>
        {error ? <p role="alert" className={styles.error}>{error}</p> : null}
        {children}
      </div>
      {footer ? <div className={styles.footer}>{footer}</div> : null}
    </div>
  )
}

/** A full-width button. The one that moves on is `primary`, a choice `outline`, and a way past `ghost`. */
export function StageButton({ className, variant = 'outline', ...props }: ComponentProps<typeof Button>) {
  return <Button variant={variant} className={cn(styles.action, className)} {...props} />
}

/** The field above a `StageButton`; pass it to `Input` or `Textarea`. */
export const stageField = styles.field
