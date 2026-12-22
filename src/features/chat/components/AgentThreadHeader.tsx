'use client'

import type { ReactNode } from 'react'
import { Button } from '@overlay/ui/primitives'
import { AgentCreature } from '@/components/orb/Creature'
import { ContextSidebarToggle, useSidebarCollapsed } from '@/components/layout/AppBreadcrumbProvider'
import { FLOATING_BUTTON, FloatingBar } from '@/components/layout/FloatingBar'

/** The agent a thread is with, and the panel its pill opens. */
export type AgentPanelControl = {
  agent: { name: string; avatarColor?: string; avatarShape?: string; isDefault?: boolean }
  panelOpen: boolean
  onTogglePanel(): void
}

/**
 * An agent thread's header: round buttons and the agent's pill floating over the transcript. The pill opens the agent's
 * settings, and names the thread when the sidebar that lists it is hidden.
 */
export function AgentThreadHeader({ agent, panelOpen, onTogglePanel, title, working = false, note, actions }: AgentPanelControl & {
  title: string
  working?: boolean
  /** Who else reads the thread or where it came from. */
  note?: ReactNode
  actions?: ReactNode
}) {
  const sidebarCollapsed = useSidebarCollapsed()
  return (
    <FloatingBar data-slot="agent-thread-header" left={<ContextSidebarToggle className={FLOATING_BUTTON} />} right={actions}>
      <h1 className="sr-only">{title}</h1>
      <Button
        variant="ghost"
        type="button"
        data-pill
        aria-expanded={panelOpen}
        aria-label={`${agent.name} settings`}
        onClick={onTogglePanel}
        className="floating-glass h-10 min-w-0 max-w-[420px] shrink gap-2 rounded-full py-0 pl-2 pr-4 text-sm font-medium text-(--foreground)"
      >
        <AgentCreature agent={agent} isDefault={agent.isDefault} size={26} working={working} />
        <span className="max-w-full shrink-0 truncate">{agent.name}</span>
        {sidebarCollapsed ? <span className="hidden min-w-0 truncate text-[13px] font-normal text-(--muted) sm:block">{title}</span> : null}
        {note ? <span className="flex shrink-0 items-center text-xs font-normal text-(--muted) empty:hidden">{note}</span> : null}
      </Button>
    </FloatingBar>
  )
}
