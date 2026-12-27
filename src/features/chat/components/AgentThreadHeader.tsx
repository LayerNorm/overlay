'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { Button, Swap } from '@overlay/ui/primitives'
import { AgentCreature } from '@/components/orb/Creature'
import { ContextSidebarToggle, useSidebarCollapsed } from '@/components/layout/AppBreadcrumbProvider'
import { FloatingBar } from '@/components/layout/FloatingBar'

/** The agent a thread is with, and the panel its pill opens. */
export type AgentPanelControl = {
  agent: { name: string; avatarColor?: string; avatarShape?: string; isDefault?: boolean }
  panelOpen: boolean
  onTogglePanel(): void
  /** Replaces the message box while the agent can't work, such as when it has no model the workspace can use. */
  blocked?: ReactNode
}

/** A thread that opens at once never says it is syncing. */
const SYNC_DELAY_MS = 250
const SYNCED_MS = 1500

/** "Syncing" while a thread catches up, then "Synced" for a moment. */
function SyncState({ syncing }: { syncing: boolean }) {
  const [phase, setPhase] = useState<'none' | 'syncing' | 'synced'>('none')
  useEffect(() => {
    if (syncing) {
      const timer = setTimeout(() => setPhase('syncing'), SYNC_DELAY_MS)
      return () => clearTimeout(timer)
    }
    const synced = setTimeout(() => setPhase((current) => (current === 'syncing' ? 'synced' : current)), 0)
    const done = setTimeout(() => setPhase('none'), SYNCED_MS)
    return () => { clearTimeout(synced); clearTimeout(done) }
  }, [syncing])
  if (phase === 'none') return null
  return (
    <span className="sync-state relative shrink-0 text-xs font-normal text-(--muted)">
      <Swap id={phase} distance={7} whole>
        {phase === 'syncing' ? <span className="step-shimmer">Syncing</span> : (
          <span className="flex items-center gap-1"><Check size={13} strokeWidth={2.4} aria-hidden className="text-(--success)" />Synced</span>
        )}
      </Swap>
    </span>
  )
}

/**
 * An agent thread's header: round buttons and the agent's pill floating over the transcript. The pill opens the agent's
 * settings, and names the thread when the sidebar that lists it is hidden.
 */
export function AgentThreadHeader({ agent, panelOpen, onTogglePanel, title, working = false, syncing = false, note, actions }: AgentPanelControl & {
  title: string
  working?: boolean
  /** The thread's messages are still arriving. */
  syncing?: boolean
  /** Who else reads the thread or where it came from. */
  note?: ReactNode
  actions?: ReactNode
}) {
  const sidebarCollapsed = useSidebarCollapsed()
  return (
    <FloatingBar data-slot="agent-thread-header" left={<ContextSidebarToggle />} right={actions}>
      <h1 className="sr-only">{title}</h1>
      <Button
        variant="ghost"
        type="button"
        data-pill
        aria-expanded={panelOpen}
        aria-label={`${agent.name} settings`}
        onClick={onTogglePanel}
        className="floating-glass h-[38px] min-w-0 max-w-[420px] shrink gap-2 rounded-full py-0 pl-2 pr-4 text-sm font-medium text-(--foreground)"
      >
        <AgentCreature agent={agent} isDefault={agent.isDefault} size={26} working={working} />
        <span className="max-w-full shrink-0 truncate">{agent.name}</span>
        {sidebarCollapsed ? <span className="hidden min-w-0 truncate text-[13px] font-normal text-(--muted) sm:block">{title}</span> : null}
        <SyncState syncing={syncing} />
        {note ? <span className="flex shrink-0 items-center text-xs font-normal text-(--muted) empty:hidden">{note}</span> : null}
      </Button>
    </FloatingBar>
  )
}
