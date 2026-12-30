'use client'

import { forwardRef, type HTMLAttributes, type ReactNode, type Ref } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import { DelayedTooltip } from './DelayedTooltip'

/** One line in the message box above the text, on the same columns as + | text | send. Styles: `.composer-row` in globals.css. */
export const ComposerRow = forwardRef<HTMLElement, {
  as?: 'li' | 'div'
  icon: LucideIcon
  /** Shown at the end until the row is hovered or focused, when `actions` take its place. */
  note?: string
  actions: ReactNode
  /** Keeps `actions` in sight. */
  showActions?: boolean
  children: ReactNode
  'data-leaving'?: ''
} & HTMLAttributes<HTMLElement>>(function ComposerRow(
  { as = 'div', icon: Icon, note, actions, showActions = false, children, className = '', ...rest }, ref,
) {
  const Tag = as as 'div'
  return (
    <Tag ref={ref as Ref<HTMLDivElement>} {...rest} className={`composer-row group/row ${className}`}>
      <span className="grid place-items-center text-(--muted-light)" aria-hidden><Icon size={15} strokeWidth={1.75} /></span>
      <span className="min-w-0 truncate px-1 text-[13px] text-(--muted) group-hover/row:text-(--foreground) group-focus-within/row:text-(--foreground) group-data-[menu-open]/row:text-(--foreground)">
        {children}
      </span>
      <span className="flex items-center">
        {note ? <span className="px-2 text-xs text-(--muted-light) group-focus-within/row:hidden group-hover/row:hidden [@media(hover:none)]:hidden">{note}</span> : null}
        <span className={showActions ? 'flex items-center' : 'composer-row-actions'}>{actions}</span>
      </span>
    </Tag>
  )
})

export function ComposerRowButton({ label, disabled = false, onClick, children }: {
  label: string
  disabled?: boolean
  onClick(): void
  children: ReactNode
}) {
  return (
    <DelayedTooltip label={label} side="top">
      <Button
        variant="ghost" size="icon" type="button" aria-label={label} disabled={disabled} onClick={onClick}
        className="size-8 rounded-full p-0 text-(--muted) hover:bg-(--foreground)/7 hover:text-(--foreground)"
      >
        {children}
      </Button>
    </DelayedTooltip>
  )
}
