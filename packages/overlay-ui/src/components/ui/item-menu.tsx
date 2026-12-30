'use client'

import * as React from 'react'
import { Check, ChevronRight, type LucideIcon } from 'lucide-react'
import { createPortal } from 'react-dom'
import { DropdownMenu as Menu, Slot } from 'radix-ui'
import { cn } from '../../utils/cn'
import { floatingLayerClassName } from './floating-surface'

/**
 * One thing a person can do with an item. Each item lists its actions once, and both its right-click menu
 * (`ItemContextMenu`) and its ⋯ button (`ItemDropdownMenu`) show that list.
 */
export type MenuAction = {
  id: string
  label: string
  icon?: LucideIcon
  /** Any other picture, such as an avatar, in place of `icon`. */
  leading?: React.ReactNode
  /** Runs once the menu has closed, so it can open a dialog or move the focus. */
  onSelect?: () => void
  /** Runs on the click itself, which browsers require for copying. */
  immediate?: boolean
  /** The keyboard shortcut, at the end of the row. */
  hint?: string
  destructive?: boolean
  disabled?: boolean
  /** Shows a check when true and leaves room for one when false. */
  checked?: boolean
  /** Opens a second menu instead of running anything. */
  items?: MenuAction[]
}

/** Groups are set apart by space, not lines. Empty groups and `false` rows are left out. */
export type MenuGroups = ReadonlyArray<ReadonlyArray<MenuAction | false | null | undefined>>

const surface = cn(
  floatingLayerClassName,
  'min-w-50 max-w-70 rounded-xl bg-(--menu-fill,var(--surface-elevated)) p-1 text-(--foreground) shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_6%,transparent),0_16px_40px_rgb(0_0_0/0.18)]',
)
const row =
  'flex h-7.5 w-full cursor-default items-center gap-2.5 rounded-lg pr-2.5 pl-2 text-left text-[13px] outline-hidden select-none data-disabled:opacity-45 data-highlighted:bg-(--foreground)/8 data-[state=open]:bg-(--foreground)/8 [&>svg]:size-[15px] [&>svg]:shrink-0'

function Row({ action, run }: { action: MenuAction; run(action: MenuAction): void }) {
  const Icon = action.icon
  const content = (
    <>
      {action.leading ?? (Icon ? <Icon strokeWidth={1.75} className={action.destructive ? undefined : 'text-(--muted)'} aria-hidden /> : null)}
      <span className="min-w-0 flex-1 truncate">{action.label}</span>
      {action.hint ? <kbd className="font-[inherit] text-xs text-(--muted)">{action.hint}</kbd> : null}
    </>
  )
  if (action.items) {
    return (
      <Menu.Sub>
        <Menu.SubTrigger disabled={action.disabled} className={row}>
          {content}
          <ChevronRight strokeWidth={1.75} className="text-(--muted)" aria-hidden />
        </Menu.SubTrigger>
        <Menu.Portal>
          <Menu.SubContent
            sideOffset={4} alignOffset={-4} collisionPadding={8} loop
            className={cn(surface, 'max-h-[min(20rem,calc(100dvh-16px))]')}
          >
            {action.items.map(item => <Row key={item.id} action={item} run={run} />)}
          </Menu.SubContent>
        </Menu.Portal>
      </Menu.Sub>
    )
  }
  if (action.checked !== undefined) {
    return (
      <Menu.CheckboxItem checked={action.checked} disabled={action.disabled} className={row} onSelect={() => run(action)}>
        {content}
        {action.checked ? <Check strokeWidth={1.75} className="text-(--muted)" aria-hidden /> : null}
      </Menu.CheckboxItem>
    )
  }
  return (
    <Menu.Item
      disabled={action.disabled}
      className={cn(row, action.destructive && 'text-red-600 dark:text-red-400')}
      onSelect={() => run(action)}
    >
      {content}
    </Menu.Item>
  )
}

function Rows({ groups, run }: { groups: MenuGroups; run(action: MenuAction): void }) {
  const shown = groups.map(group => group.filter(action => Boolean(action)) as MenuAction[]).filter(group => group.length > 0)
  return shown.map((group, index) => (
    <Menu.Group key={group[0]!.id} className={index > 0 ? 'mt-[7px]' : undefined}>
      {group.map(action => <Row key={action.id} action={action} run={run} />)}
    </Menu.Group>
  ))
}

/** Holds a chosen action until the menu has closed and let go of the focus. */
function useRunOnClose() {
  const chosen = React.useRef<MenuAction | null>(null)
  return {
    run: (action: MenuAction) => {
      if (action.immediate) action.onSelect?.()
      else chosen.current = action
    },
    onCloseAutoFocus: (event: Event) => {
      const action = chosen.current
      if (!action) return
      chosen.current = null
      event.preventDefault()
      action.onSelect?.()
    },
  }
}

/** Text fields keep the system menu, and Shift opens it anywhere. */
function keepsSystemMenu(event: React.MouseEvent, also?: string) {
  const target = event.target as Element
  return event.shiftKey || Boolean(target.closest?.(`input, textarea, [contenteditable=""], [contenteditable="true"]${also ? `, ${also}` : ''}`))
}

type Point = { x: number; y: number }
/** How long a finger rests before the menu opens, since iPhones have no right-click event. */
const LONG_PRESS_MS = 600

/**
 * The right-click menu of the one element inside it. The element gets `data-menu-open` while its menu is open, to stay
 * highlighted. Lists can have hundreds of these, so nothing but the handlers exists until a menu opens. Whatever a
 * wrapper such as a tooltip gives its child goes on to the element itself.
 */
export function ItemContextMenu({ groups, children, label, disabled = false, mouseOnly = false, systemMenuOn, onPress, ...rest }: {
  groups: () => MenuGroups
  children: React.ReactElement
  label?: string
  disabled?: boolean
  /** Leaves long press to the system, for text people select on a phone. */
  mouseOnly?: boolean
  /** Selector for other things inside that keep the system menu, such as links. */
  systemMenuOn?: string
  /** Runs as the button that opens the menu goes down, before the browser reacts to it. */
  onPress?(element: Element): void
} & Omit<React.ComponentProps<'span'>, 'children'>) {
  const [point, setPoint] = React.useState<Point | null>(null)
  const pointer = React.useRef('mouse')
  const press = React.useRef<number | undefined>(undefined)
  const longPressed = React.useRef(false)
  const cancelPress = () => window.clearTimeout(press.current)
  React.useEffect(() => () => window.clearTimeout(press.current), [])

  return (
    <>
      <Slot.Root
        onPointerDownCapture={(event: React.PointerEvent) => {
          pointer.current = event.pointerType
          longPressed.current = false
          if (event.button === 2 || event.ctrlKey) onPress?.(event.currentTarget)
        }}
        onPointerDown={(event: React.PointerEvent) => {
          cancelPress()
          if (disabled || event.pointerType === 'mouse' || mouseOnly || keepsSystemMenu(event, systemMenuOn)) return
          const at = { x: event.clientX, y: event.clientY }
          press.current = window.setTimeout(() => {
            longPressed.current = true
            setPoint(at)
          }, LONG_PRESS_MS)
        }}
        onPointerMove={cancelPress}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        // Lifting the finger that opened the menu must not also press what is under it.
        onClickCapture={(event: React.MouseEvent) => {
          if (!longPressed.current) return
          longPressed.current = false
          event.preventDefault()
          event.stopPropagation()
        }}
        onContextMenu={(event: React.MouseEvent) => {
          cancelPress()
          if (disabled || event.defaultPrevented || keepsSystemMenu(event, systemMenuOn) || (mouseOnly && pointer.current === 'touch')) return
          event.preventDefault()
          setPoint({ x: event.clientX, y: event.clientY })
        }}
      >
        <Slot.Root {...rest} data-menu-open={point && !disabled ? '' : undefined}>{children}</Slot.Root>
      </Slot.Root>
      {point && !disabled ? <MenuAt key={`${point.x},${point.y}`} point={point} label={label} groups={groups} onClose={() => setPoint(null)} /> : null}
    </>
  )
}

/** The open right-click menu, at the pointer. */
function MenuAt({ point, label, groups, onClose }: { point: Point; label?: string; groups: () => MenuGroups; onClose(): void }) {
  const { run, onCloseAutoFocus } = useRunOnClose()
  const [before] = React.useState(() => document.activeElement)
  const leftByPointer = React.useRef(false)
  return (
    <Menu.Root open onOpenChange={(open) => { if (!open) onClose() }} modal={false}>
      {createPortal(
        <Menu.Trigger asChild>
          <span aria-hidden tabIndex={-1} className="pointer-events-none fixed size-0" style={{ left: point.x, top: point.y }} />
        </Menu.Trigger>,
        document.body,
      )}
      <Menu.Portal>
        <Menu.Content
          aria-label={label} side="right" align="start" sideOffset={2} alignOffset={-4} collisionPadding={8} loop
          className={cn(surface, 'max-h-(--radix-dropdown-menu-content-available-height)')}
          onInteractOutside={() => { leftByPointer.current = true }}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus(event)
            if (event.defaultPrevented) return
            event.preventDefault()
            // A click elsewhere has already put the focus where the person wants it.
            if (!leftByPointer.current && before instanceof HTMLElement) before.focus({ preventScroll: true })
          }}
          // A menu inside a clickable row must not click the row (React events cross the portal).
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => { event.preventDefault(); event.stopPropagation() }}
        >
          <LazyRows groups={groups} run={run} />
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** Mounted with the open menu, so closed menus never build their actions. */
function LazyRows({ groups, run }: { groups: () => MenuGroups; run(action: MenuAction): void }) {
  return <Rows groups={groups()} run={run} />
}

/** The same menu from a button, usually ⋯. */
export function ItemDropdownMenu({ groups, children, label, align = 'end', side, open, onOpenChange }: {
  groups: () => MenuGroups
  children: React.ReactElement
  label?: string
  align?: 'start' | 'end'
  side?: 'top' | 'bottom' | 'left' | 'right'
  open?: boolean
  onOpenChange?(open: boolean): void
}) {
  const { run, onCloseAutoFocus } = useRunOnClose()
  return (
    <Menu.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <Menu.Trigger asChild>{children}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          aria-label={label} align={align} side={side} sideOffset={6} collisionPadding={8} loop
          className={cn(surface, 'max-h-(--radix-dropdown-menu-content-available-height)')}
          onCloseAutoFocus={onCloseAutoFocus}
          onClick={(event) => event.stopPropagation()}
        >
          <LazyRows groups={groups} run={run} />
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
