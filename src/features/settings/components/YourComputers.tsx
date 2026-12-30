'use client'

import { LocalAgentAccess } from './LocalAgentAccess'
import { localPathName } from '@/shared/agents/local-paths'
import { useState, type ReactNode } from 'react'
import { useMutation } from 'convex/react'
import { AppWindow, Bot, Folder, Globe, Laptop, Trash2, type LucideIcon } from 'lucide-react'
import {
  Button, Checkbox, Popover, PopoverContent, PopoverTrigger, Switch, toast,
} from '@overlay/ui/primitives'
import { unstyledButton } from '@overlay/ui/control-reset'
import type { AgentEnvironmentResource } from '@overlay/api-client'
import { api } from '../../../../convex/_generated/api'
import { AgentCreature } from '@/components/orb/Creature'
import { confirmAction } from '@/components/dialogs/confirm-action'
import { useAuth } from '@/contexts/AuthContext'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { useLiveAgentEnvironments } from '@/hooks/use-connections'
import { grantRoots, groupComputers, type ComputerGroup } from '@/shared/agents/your-computers'

/**
 * The person's own computers in Settings → Computers (internal/develop/local-computer.md): one entry for each Mac or
 * PC, with Overlay, Chrome, folders and automations on it. The switch keeps every thread and automation off it, and
 * the bin removes its access. A thread in the cloud asks before it first uses one; automations can't ask, so only the
 * agents chosen here may use it in them.
 */

type Row = AgentEnvironmentResource

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message.replace(/^.*ConvexError: /, '').split('\n')[0] || fallback : fallback

export function YourComputers() {
  const { user } = useAuth()
  const { activeWorkspaceId } = useWorkspace()
  const { available: inDesktopApp, environmentId } = useThisComputer(activeWorkspaceId)
  const environments = useLiveAgentEnvironments()
  const { computers, browsers } = groupComputers((environments ?? []).filter((environment) => environment.approvedByUserId === user?.id
    && environment.revokedAt === undefined && environment.status !== 'revoked' && environment.status !== 'pending'))
  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-(--foreground)">Your computers</h2>
      {environments === undefined ? null : computers.length + browsers.length === 0 ? (
        <p className="rounded-[18px] bg-(--soft-group) p-6 text-center text-sm text-(--muted)">
          {inDesktopApp
            ? 'Connect this computer in Settings → Desktop so agents in the cloud can use it when you allow them.'
            : 'Open the Overlay desktop app on a computer to connect it. Its threads stay on it, and agents can use it when you allow them.'}
        </p>
      ) : (
        <>
          {computers.map((group) => <ComputerCard key={group.id} group={group} here={environmentId} />)}
          {browsers.map((browser) => <BrowserCard key={browser.id} browser={browser} />)}
        </>
      )}
    </div>
  )
}

/** Turns rows on and off for agents, and removes them. */
function useComputerActions() {
  const { activeWorkspaceId } = useWorkspace()
  const setPaused = useMutation(api.agents.computers.setPaused)
  const removeRows = useMutation(api.agents.computers.remove)
  const [busy, setBusy] = useState(false)
  const run = async (action: (workspaceId: string) => Promise<unknown>, failed: string) => {
    if (!activeWorkspaceId) return
    setBusy(true)
    try {
      await action(activeWorkspaceId)
    } catch (error) {
      toast.error(errorText(error, failed))
    } finally {
      setBusy(false)
    }
  }
  return {
    busy,
    toggle: (rows: readonly Row[], on: boolean) => run(
      (workspaceId) => Promise.all(rows.map((row) => setPaused({ workspaceId, environmentId: row.id, paused: !on }))),
      'Couldn’t change this computer.',
    ),
    remove: async (rows: readonly Row[], title: string, description: string, done: string) => {
      if (!await confirmAction({ title, description, confirmLabel: 'Remove' })) return
      await run(async (workspaceId) => {
        await removeRows({ workspaceId, environmentIds: rows.map((row) => row.id) })
        toast.success(done)
      }, 'Couldn’t remove it.')
    },
  }
}

function Card({ Icon, name, on, status, online, busy, onToggle, onRemove, children }: {
  Icon: LucideIcon
  name: string
  on: boolean
  status: string
  online: boolean
  busy: boolean
  onToggle(on: boolean): void
  onRemove(): void
  children?: ReactNode
}) {
  return (
    <div className="rounded-[18px] bg-(--soft-group) p-4">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-(--surface-subtle) text-(--muted)"><Icon size={17} strokeWidth={1.75} /></div>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium text-(--foreground)">{name}</h3>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-(--muted)">
            <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${on && online ? 'bg-green-500' : 'bg-(--muted-light)'}`} />
            <span className="truncate">{status}</span>
          </p>
        </div>
        <Button variant="ghost" type="button" aria-label={`Remove ${name}`} disabled={busy} onClick={onRemove}
          className={unstyledButton('rounded-lg p-2 text-(--muted) hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50')}><Trash2 size={15} /></Button>
        <Switch checked={on} disabled={busy} aria-label={`Let agents use ${name}`} onCheckedChange={onToggle} />
      </div>
      {children}
    </div>
  )
}

function Part({ Icon, name, value, title, children }: { Icon: LucideIcon; name: string; value?: string; title?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-2 text-xs text-(--muted)">
      <Icon size={14} strokeWidth={1.75} className="shrink-0" />
      <span className="shrink-0 text-(--foreground)">{name}</span>
      <span className="min-w-0 flex-1 truncate text-right" title={title}>{value}</span>
      {children}
    </div>
  )
}

function ComputerCard({ group, here }: { group: ComputerGroup<Row>; here: string | null }) {
  const { activeWorkspaceId } = useWorkspace()
  const { computer, rows, browsers } = group
  const { busy, toggle, remove } = useComputerActions()
  const on = rows.every((row) => row.pausedAt === undefined)
  const online = computer.status === 'online'
  const roots = computer.filesystemGrant?.mode === 'all_user_files' ? null : [...new Set(rows.flatMap((row) => grantRoots(row.filesystemGrant)))]
  return (
    <Card Icon={Laptop} name={computer.name} on={on} online={online} busy={busy}
      status={!on ? 'Off for agents' : online ? 'Online' : offlineLabel(computer.lastSeenAt)}
      onToggle={(next) => void toggle(rows, next)}
      onRemove={() => void remove([...rows, ...browsers], `Remove ${computer.name}?`,
        `Agents lose access to it${browsers.length ? ' and to Chrome on it' : ''}. Threads and files on the computer stay there. To add it back, open Overlay on it and connect it in Settings → Desktop.`,
        'Computer removed.')}>
      <div className="mt-3 border-t border-(--border) pt-2">
        <Part Icon={AppWindow} name="Overlay app" value={online ? 'Connected' : 'Not open'} />
        {browsers.map((browser) => (
          <Part key={browser.id} Icon={Globe} name="Chrome"
            value={browser.pausedAt !== undefined ? 'Off' : browser.status === 'online' ? 'Connected' : 'Not open'}>
            <Switch checked={on && browser.pausedAt === undefined} disabled={busy || !on} aria-label={`Let agents use Chrome on ${computer.name}`}
              onCheckedChange={(next) => void toggle([browser], next)} />
          </Part>
        ))}
        <Part Icon={Folder} name="Folders" value={roots ? foldersLabel(roots) : 'All your files'} title={roots?.join('\n')} />
        {here && activeWorkspaceId && rows.some(row => row.id === here) && (
          <Part Icon={Bot} name="Connected apps (MCP)">
            <LocalAgentAccess workspaceId={activeWorkspaceId} environmentId={here} disabled={!on} />
          </Part>
        )}
        <Part Icon={Bot} name="Automations"><AutomationAgents rows={rows} disabled={!on} /></Part>
      </div>
    </Card>
  )
}

/** A browser on a computer without the Overlay app, or one not matched to its computer yet. */
function BrowserCard({ browser }: { browser: Row }) {
  const { busy, toggle, remove } = useComputerActions()
  const on = browser.pausedAt === undefined
  const online = browser.status === 'online'
  return (
    <Card Icon={Globe} name={browser.name} on={on} online={online} busy={busy}
      status={!on ? 'Off for agents' : online ? 'Online' : offlineLabel(browser.lastSeenAt)}
      onToggle={(next) => void toggle([browser], next)}
      onRemove={() => void remove([browser], `Remove ${browser.name}?`,
        'Agents lose access to this browser. To add it back, open the Overlay extension in it.', 'Browser removed.')} />
  )
}

function offlineLabel(lastSeenAt: number | null | undefined) {
  if (!lastSeenAt) return 'Offline'
  const minutes = Math.floor(Math.max(0, Date.now() - lastSeenAt) / 60_000)
  const [count, unit] = minutes < 1 ? [0, ''] : minutes < 60 ? [minutes, 'minute']
    : minutes < 24 * 60 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / (24 * 60)), 'day']
  return count === 0 ? 'Offline · last seen just now' : `Offline · last seen ${count} ${unit}${count === 1 ? '' : 's'} ago`
}

function foldersLabel(roots: readonly string[]) {
  const names = roots.map((root) => localPathName(root))
  return names.length === 0 ? 'None' : names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
}

function AutomationAgents({ rows, disabled }: { rows: readonly Row[]; disabled: boolean }) {
  const { activeWorkspaceId } = useWorkspace()
  const directory = useAgentDirectory()
  const save = useMutation(api.agents.computers.setAutomationAgents)
  const chosen = new Set(rows.flatMap((row) => row.automationAgentIds ?? []))
  const agents = directory.agents ?? []
  const names = agents.filter((agent) => chosen.has(agent.id)).map((agent) => agent.name)

  const change = async (agentId: string, allowed: boolean) => {
    if (!activeWorkspaceId) return
    const next = new Set(chosen)
    if (allowed) next.add(agentId)
    else next.delete(agentId)
    try {
      await Promise.all(rows.map((row) => save({ workspaceId: activeWorkspaceId, environmentId: row.id, agentIds: [...next] })))
    } catch (error) {
      toast.error(errorText(error, 'Couldn’t change automation access.'))
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" disabled={disabled} className="-mr-1.5 h-6 px-1.5 text-xs font-normal text-(--muted)">
          {names.length === 0 ? 'None allowed' : names.length <= 2 ? names.join(', ') : `${names.length} agents`}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-2">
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
