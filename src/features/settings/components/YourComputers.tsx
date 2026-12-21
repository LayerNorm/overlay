'use client'

import { localPathName } from '@/shared/agents/local-paths'
import { useState } from 'react'
import { useMutation } from 'convex/react'
import { Bot, Folder, Globe, Laptop } from 'lucide-react'
import {
  Button, Checkbox, Popover, PopoverContent, PopoverTrigger, Switch, toast,
} from '@overlay/ui/primitives'
import type { AgentEnvironmentResource } from '@overlay/api-client'
import { api } from '../../../../convex/_generated/api'
import { AgentCreature } from '@/components/orb/Creature'
import { useAuth } from '@/contexts/AuthContext'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { useLiveAgentEnvironments } from '@/hooks/use-connections'

/**
 * The person's own computers in Settings → Computers (internal/develop/local-computer.md): each Mac or PC and browser
 * they connected, whether it is online, and a switch that keeps every thread and automation off it. A thread in the
 * cloud asks before it first uses one; automations can't ask, so only the agents chosen here may use it in them.
 */

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message.replace(/^.*ConvexError: /, '').split('\n')[0] || fallback : fallback

export function YourComputers() {
  const { user } = useAuth()
  const { activeWorkspaceId } = useWorkspace()
  const inDesktopApp = useThisComputer(activeWorkspaceId).available
  const environments = useLiveAgentEnvironments()
  const mine = (environments ?? []).filter((environment) => environment.approvedByUserId === user?.id
    && environment.revokedAt === undefined && environment.status !== 'revoked' && environment.status !== 'pending')
  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-(--foreground)">Your computers</h2>
      {environments === undefined ? null : mine.length === 0 ? (
        <p className="rounded-xl border border-dashed border-(--border) p-6 text-center text-sm text-(--muted)">
          {inDesktopApp
            ? 'Connect this computer in Settings → Desktop so agents in the cloud can use it when you allow them.'
            : 'Open the Overlay desktop app on a computer to connect it. Its threads stay on it, and agents can use it when you allow them.'}
        </p>
      ) : mine.map((environment) => <YourComputerRow key={environment.id} environment={environment} />)}
    </div>
  )
}

function YourComputerRow({ environment }: { environment: AgentEnvironmentResource }) {
  const { activeWorkspaceId } = useWorkspace()
  const setPaused = useMutation(api.agents.computers.setPaused)
  const [busy, setBusy] = useState(false)
  const on = environment.pausedAt === undefined
  const online = environment.status === 'online'
  const browser = environment.kind === 'browser'
  const Icon = browser ? Globe : Laptop
  const roots = environment.filesystemGrant?.mode === 'selected_roots' ? environment.filesystemGrant.roots : null

  const toggle = async (next: boolean) => {
    if (!activeWorkspaceId) return
    setBusy(true)
    try {
      await setPaused({ workspaceId: activeWorkspaceId, environmentId: environment.id, paused: !next })
    } catch (error) {
      toast.error(errorText(error, 'Couldn’t change this computer.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-xl border border-(--border) bg-(--surface-elevated) p-4">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-(--surface-subtle) text-(--muted)"><Icon size={17} strokeWidth={1.75} /></div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium text-(--foreground)">{environment.name}</h3>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-(--muted)">
            <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${!on ? 'bg-(--muted-light)' : online ? 'bg-green-500' : 'bg-(--muted-light)'}`} />
            {!on ? 'Off: no thread or automation can use it' : online ? 'Online' : 'Offline'}
            {browser ? ' · Browser' : ''}
          </p>
          {browser ? null : (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-(--muted)">
              <span className="flex min-w-0 items-center gap-1.5" title={roots ? roots.join('\n') : undefined}>
                <Folder size={13} strokeWidth={1.75} className="shrink-0" />
                <span className="truncate">{roots ? foldersLabel(roots) : 'All your files'}</span>
              </span>
              <AutomationAgents environment={environment} disabled={!on} />
            </div>
          )}
        </div>
        <Switch checked={on} disabled={busy} aria-label={`Let agents use ${environment.name}`} onCheckedChange={(next) => void toggle(next)} />
      </div>
    </div>
  )
}

function foldersLabel(roots: readonly string[]) {
  const names = roots.map((root) => localPathName(root))
  return names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
}

function AutomationAgents({ environment, disabled }: { environment: AgentEnvironmentResource; disabled: boolean }) {
  const { activeWorkspaceId } = useWorkspace()
  const directory = useAgentDirectory()
  const save = useMutation(api.agents.computers.setAutomationAgents)
  const chosen = new Set(environment.automationAgentIds ?? [])
  const agents = directory.agents ?? []
  const names = agents.filter((agent) => chosen.has(agent.id)).map((agent) => agent.name)

  const change = async (agentId: string, allowed: boolean) => {
    if (!activeWorkspaceId) return
    const next = new Set(chosen)
    if (allowed) next.add(agentId)
    else next.delete(agentId)
    try {
      await save({ workspaceId: activeWorkspaceId, environmentId: environment.id, agentIds: [...next] })
    } catch (error) {
      toast.error(errorText(error, 'Couldn’t change automation access.'))
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" disabled={disabled} className="-mx-1.5 h-6 gap-1.5 px-1.5 text-xs font-normal text-(--muted)">
          <Bot size={13} strokeWidth={1.75} />
          {names.length === 0 ? 'No automations' : `Automations: ${names.length <= 2 ? names.join(', ') : `${names.length} agents`}`}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <p className="px-2 pb-2 pt-1 text-xs leading-relaxed text-(--muted)">
          Automations run when nobody is there to ask. Only these agents may use this computer in them.
        </p>
        <div className="max-h-64 overflow-y-auto">
          {agents.map((agent) => (
            <label key={agent.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] text-(--foreground) hover:bg-(--surface-subtle)">
              <Checkbox checked={chosen.has(agent.id)} onCheckedChange={(next) => void change(agent.id, next === true)} />
              <AgentCreature agent={agent} size={18} isDefault={agent.isDefault} />
              <span className="truncate">{agent.name}</span>
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
