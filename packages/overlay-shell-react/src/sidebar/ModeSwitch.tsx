'use client'

import type { LucideIcon } from 'lucide-react'
import { Building2, User } from '@overlay/ui/icons'
import { cn } from '@overlay/ui'
import { Button } from '@overlay/ui/primitives'
import { DelayedTooltip } from '@overlay/ui/overlays'
import type { PanelScope } from '../types'
import { SelectionGlide } from './SelectionGlide'

/** Workspace first: it is the default mode. A building and a person, so the two never look alike. */
export const MODE_OPTIONS: ReadonlyArray<{ id: PanelScope; label: string; icon: LucideIcon }> = [
  { id: 'workspace', label: 'Workspace', icon: Building2 },
  { id: 'personal', label: 'Personal', icon: User },
]

/**
 * The one Workspace | Personal switch: in the primary rail directly below More, or as a row beside the account in the
 * narrow layout. It changes every section at once, so the contextual panels have no scope toggle of their own.
 */
export function ModeSwitch({ scope, onChange, orientation = 'column' }: { scope: PanelScope; onChange: (scope: PanelScope) => void; orientation?: 'column' | 'row' }) {
  const row = orientation === 'row'
  return (
    <div role="radiogroup" aria-label="Mode" className={cn('shrink-0 p-0.5', row ? 'rounded-xl bg-(--shell-fill)' : 'mt-2 w-10 rounded-xl border border-(--border)')}>
      <SelectionGlide selector='[aria-checked="true"]' highlightClassName={row ? 'tabbed-sidebar-highlight' : undefined} className={cn('flex gap-0.5', row ? null : 'flex-col')}>
        {MODE_OPTIONS.map(({ id, label, icon: Icon }) => {
          const active = scope === id
          return (
            <DelayedTooltip key={id} label={label} side={row ? 'top' : 'right'}>
              <Button
                variant="ghost"
                size="icon"
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={label}
                onClick={() => { if (!active) onChange(id) }}
                className={cn(
                  row ? 'h-[30px] w-9 rounded-[10px]' : 'size-[34px] rounded-[9px]',
                  active
                    ? 'bg-(--surface-subtle) text-(--foreground) hover:bg-(--surface-subtle)'
                    : 'text-(--muted-light) hover:bg-transparent hover:text-(--foreground)',
                )}
              >
                <Icon size={row ? 17 : 19} aria-hidden />
              </Button>
            </DelayedTooltip>
          )
        })}
      </SelectionGlide>
    </div>
  )
}
