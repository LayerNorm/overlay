'use client'

import { PanelRight } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'

export function RightSidebarToggle({ open, onToggle }: { open: boolean; onToggle(): void }) {
  return (
    <Button
      variant="ghost"
      size="icon"
      type="button"
      aria-label={open ? 'Close sidebar' : 'Open sidebar'}
      aria-pressed={open}
      onClick={onToggle}
      className={`h-8 w-8 rounded-md text-(--muted) hover:bg-(--surface-subtle) hover:text-(--foreground) ${
        open ? 'bg-(--surface-subtle) text-(--foreground)' : ''
      }`}
    >
      <PanelRight size={15} />
    </Button>
  )
}
