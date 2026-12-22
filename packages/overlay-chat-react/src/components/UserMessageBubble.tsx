'use client'

import { Bubble, BubbleContent } from '@overlay/ui/ai'
import { unstyledButton } from '@overlay/ui/control-reset'
import { Button } from '@overlay/ui/primitives'

import { ChevronDown } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { takeMessageSent } from './just-sent'

const COLLAPSED_LINE_COUNT = 10

function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export function UserMessageBubble({
  children,
  className,
  contentClassName,
  tone = 'default',
}: {
  children: ReactNode
  className?: string
  contentClassName?: string
  tone?: 'default' | 'room-self'
}) {
  const clampRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [collapsible, setCollapsible] = useState(false)
  const [collapsedHeight, setCollapsedHeight] = useState<number | null>(null)

  useEffect(() => {
    const clamp = clampRef.current
    const content = contentRef.current
    if (!clamp || !content) return
    const clampEl = clamp

    function measure() {
      const styles = window.getComputedStyle(clampEl)
      const lineHeight = Number.parseFloat(styles.lineHeight)
      const maxHeight = Math.ceil((Number.isFinite(lineHeight) ? lineHeight : 22) * COLLAPSED_LINE_COUNT)
      setCollapsedHeight(maxHeight)
      setCollapsible(clampEl.scrollHeight > maxHeight + 1)
    }

    if (typeof ResizeObserver === 'undefined') {
      measure()
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }

    // Watch the content inside the clamp: it still changes size when a collapsed message is edited, and nothing is
    // measured on an ordinary render. Measuring on every render made each streamed chunk cost another render of
    // every message, until React stopped with "Maximum update depth exceeded" (error 185). The first callback
    // measures the message when it mounts.
    const observer = new ResizeObserver(measure)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!takeMessageSent()) return
    const bubble = contentRef.current?.closest<HTMLElement>('.chat-user-bubble')
    if (!bubble || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    bubble.animate?.([{ transform: 'translateY(56px)', opacity: 0 }, { opacity: 1, offset: 0.4 }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' })
  }, [])

  const clamped = collapsible && !expanded

  return (
    <Bubble variant="muted" align="end" className={className}>
      <BubbleContent
        className={cx(
          'chat-user-bubble select-text rounded-[18px] px-3.5 py-2.5 leading-normal',
          tone === 'room-self'
            ? 'room-message-self-bubble bg-(--room-message-self-bg)! text-(--room-message-self-text)'
            : 'text-(--foreground)',
        )}
      >
      <div className="relative">
        <div
          ref={clampRef}
          className={cx(
            'min-w-0 whitespace-pre-wrap',
            clamped && 'overflow-hidden',
            contentClassName,
          )}
          style={clamped && collapsedHeight ? { maxHeight: collapsedHeight } : undefined}
        >
          <div ref={contentRef}>{children}</div>
        </div>
        {clamped ? (
          <div className={cx(
            'pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-linear-to-b from-transparent',
            tone === 'room-self' ? 'to-(--room-message-self-bg)' : 'to-(--surface-subtle)',
          )} />
        ) : null}
      </div>
      {collapsible ? (
        <Button variant="ghost"
          type="button"
          onClick={() => setExpanded((open) => !open)}
          className={unstyledButton(`ml-auto mt-1 flex h-6 w-6 items-center justify-center rounded-md text-(--muted) transition-colors hover:bg-(--border) hover:text-(--foreground)`)}
          aria-label={expanded ? 'Collapse message' : 'Expand message'}
          title={expanded ? 'Collapse message' : 'Expand message'}
        >
          <ChevronDown
            size={15}
            strokeWidth={1.75}
            className={cx('transition-transform duration-200', expanded && 'rotate-180')}
          />
        </Button>
      ) : null}
      </BubbleContent>
    </Bubble>
  )
}
