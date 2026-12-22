import { useState } from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '../../utils/cn'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { IconButton } from './IconButton'

export interface HeaderSearchProps {
  /** Controlled query value. */
  value: string
  onChange: (value: string) => void
  /** Accessible name for both the toggle and the input. */
  label: string
  placeholder?: string
  /** Controlled open state. When omitted the component owns it. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string
}

/**
 * Collapsible header search: a toggle IconButton that expands into a compact
 * inline input. Escape clears and closes. Pair with AppScreenHeader's
 * `search` slot.
 */
export function HeaderSearch({
  value,
  onChange,
  label,
  placeholder = 'Search',
  open: openProp,
  onOpenChange,
  className,
}: HeaderSearchProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const open = openProp ?? uncontrolledOpen

  function dismiss() {
    onChange('')
    setUncontrolledOpen(false)
    onOpenChange?.(false)
  }

  function toggle() {
    if (open) {
      dismiss()
      return
    }
    setUncontrolledOpen(true)
    onOpenChange?.(true)
  }

  if (!open) {
    return (
      <IconButton aria-label={label} aria-expanded={false} className={className} onClick={toggle}>
        <Search size={16} />
      </IconButton>
    )
  }
  return (
    <div className={cn('header-search relative w-56 max-w-[44vw]', className)}>
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-(--muted)" size={15} />
      <Input
        autoFocus
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') dismiss()
        }}
        placeholder={placeholder}
        className="h-9 rounded-full pl-9 pr-9 text-sm"
      />
      <Button variant="ghost" size="icon-xs" type="button" data-segment aria-label={`Close ${label.toLowerCase()}`} onClick={toggle} className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full">
        <X size={14} />
      </Button>
    </div>
  )
}
