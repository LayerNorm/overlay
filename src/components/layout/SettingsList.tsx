'use client'

import Link from 'next/link'
import { createElement, useId, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { Check, ChevronRight, type LucideIcon } from 'lucide-react'
import { unstyledButton } from '@overlay/ui/control-reset'
import { Button, Toggle } from '@overlay/ui/primitives'

/** Rows of related settings on one rounded surface, with a quiet title above and a note below. */
export function SettingsGroup({ title, meta, note, children, ...props }: {
  title?: ReactNode
  meta?: ReactNode
  note?: ReactNode
  children?: ReactNode
} & Omit<ComponentProps<'section'>, 'title' | 'children'>) {
  const titleId = useId()
  return (
    <section aria-labelledby={title ? titleId : undefined} {...props}>
      {title ? (
        <div className="mb-1.5 flex items-baseline justify-between gap-3 px-4 text-[13px] text-(--muted)">
          <h3 id={titleId} className="min-w-0 truncate font-normal">{title}</h3>
          {meta}
        </div>
      ) : null}
      {children ? <div className="overflow-hidden rounded-[18px] bg-(--settings-group)">{children}</div> : null}
      {note ? <div className="mt-1.5 px-4 text-xs leading-[1.45] text-(--muted)">{note}</div> : null}
    </section>
  )
}

const ROW = 'settings-row flex min-h-[46px] w-full items-center gap-3 px-4 py-2 text-left text-sm text-(--foreground)'

type RowContent = {
  icon?: LucideIcon
  /** In place of an icon, such as a provider's logo. */
  leading?: ReactNode
  /** The width kept for `leading`, when it is wider than an icon. */
  leadingWidth?: number
  label: ReactNode
  /** A second line under the label. */
  hint?: ReactNode
}

/** Where the line above a row starts: under its label, past any icon. */
const ICON_WIDTH = 17
const insetOf = ({ icon, leading, leadingWidth = ICON_WIDTH }: RowContent) => (icon || leading ? { '--settings-inset': `${28 + leadingWidth}px` } as CSSProperties : undefined)

function RowLabel({ icon, leading, leadingWidth = ICON_WIDTH, label, hint }: RowContent) {
  return (
    <>
      {icon || leading ? (
        <span className="flex shrink-0 justify-center text-(--muted)" style={{ width: leadingWidth }}>
          {icon ? createElement(icon, { size: 17, strokeWidth: 1.75, 'aria-hidden': true }) : leading}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs leading-[1.4] text-(--muted)">{hint}</span> : null}
      </span>
    </>
  )
}

/** A setting or fact in a group. With `onClick` it is a button, with `href` a link; `chevron` says it opens a page. */
export function SettingsRow({ icon, leading, leadingWidth, label, hint, value, chevron = false, href, onClick, disabled, trailing, ...props }: RowContent & {
  value?: ReactNode
  chevron?: boolean
  /** Makes the row a link. */
  href?: string
  onClick?(): void
  disabled?: boolean
  /** Its own control beside the row, such as delete. */
  trailing?: ReactNode
} & Omit<ComponentProps<'button'>, 'value' | 'onClick' | 'disabled' | 'children'>) {
  const content = { icon, leading, leadingWidth, label, hint }
  const body = (
    <>
      <RowLabel {...content} />
      {value !== undefined && value !== null ? <span className="flex max-w-[55%] shrink-0 items-center gap-1.5 truncate text-(--muted)">{typeof value === 'string' ? <span className="truncate">{value}</span> : value}</span> : null}
      {chevron ? <ChevronRight size={15} strokeWidth={2} aria-hidden className="-ml-1.5 -mr-1 shrink-0 text-(--muted-light)" /> : null}
    </>
  )
  if (href) {
    return <Link href={href} style={insetOf(content)} className={`${ROW} transition-colors hover:bg-(--settings-press) focus-visible:bg-(--settings-press) focus-visible:outline-none`}>{body}</Link>
  }
  if (!onClick) return <div title={props.title} className={ROW} style={insetOf(content)}>{body}{trailing}</div>
  const button = (
    <Button variant="ghost" type="button" disabled={disabled} onClick={onClick} {...props}
      style={trailing ? undefined : insetOf(content)}
      className={unstyledButton(`${trailing ? ROW.replace('settings-row ', '') : ROW} hover:bg-(--settings-press) hover:text-(--foreground) focus-visible:bg-(--settings-press) disabled:opacity-45`)}>
      {body}
    </Button>
  )
  return trailing ? <div className="settings-row flex items-center pr-3" style={insetOf(content)}>{button}{trailing}</div> : button
}

/** One choice of several in a group; the chosen one carries a check. */
export function SettingsChoice({ selected, ...row }: RowContent & {
  selected: boolean
  onClick(): void
  disabled?: boolean
  trailing?: ReactNode
}) {
  return (
    <SettingsRow {...row} aria-pressed={selected}
      value={selected ? <Check size={16} strokeWidth={2.25} aria-hidden className="text-(--foreground)" /> : undefined} />
  )
}

export function SettingsSwitch({ checked, onCheckedChange, disabled, name, ...row }: RowContent & {
  checked: boolean
  onCheckedChange(checked: boolean): void
  disabled?: boolean
  /** The switch's accessible name. */
  name: string
}) {
  return (
    <div className={ROW} style={insetOf(row)}>
      <RowLabel {...row} />
      <Toggle checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} aria-label={name} />
    </div>
  )
}

/** What a page says when it has nothing to list. */
export function SettingsEmpty({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body?: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 py-16 text-center">
      <Icon size={20} strokeWidth={1.75} aria-hidden className="mb-1 text-(--muted)" />
      <p className="text-sm font-medium text-(--foreground)">{title}</p>
      {body ? <p className="text-[13px] leading-5 text-(--muted)">{body}</p> : null}
    </div>
  )
}
