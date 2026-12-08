'use client'

import { useMemo, useState } from 'react'
import { useMutation } from 'convex/react'
import { Check } from 'lucide-react'
import { Button, DialogFrame } from '@overlay/ui/primitives'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { AgentCreature } from '@/components/orb/Creature'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { agentModeForViewer } from '@/shared/agents/last-agent-by-workspace'
import { pinChiefs } from '@/shared/agents/chief-identity'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'

/**
 * The agents a personal channel can hold (internal/develop/workspace-and-personal.md): the viewer's own agents and
 * Personal Chief first, then workspace agents. Other people's personal agents are never listed, and the server refuses
 * them too (`assertPersonalChannelPrincipal`).
 */
export function useChannelAgentOptions(enabled: boolean) {
  const directory = useAgentDirectory({ enabled })
  return useMemo(() => {
    const agents = (directory.agents ?? []).filter((agent) => !agent.archivedAt && (agent.harness ?? 'overlay') === 'overlay')
    const ofMode = (mode: 'personal' | 'workspace') => pinChiefs(
      agents.filter((agent) => agentModeForViewer(agent, directory.viewerPrincipalId) === mode),
      directory.viewerPrincipalId,
    )
    return { loading: directory.agents === null, personal: ofMode('personal'), workspace: ofMode('workspace') }
  }, [directory.agents, directory.viewerPrincipalId])
}

function AgentOption({
  agent,
  checked,
  locked,
  onToggle,
}: {
  agent: WorkspaceAgentDirectoryItem
  checked: boolean
  locked: boolean
  onToggle: (principalId: string) => void
}) {
  const on = checked || locked
  return (
    <Button
      variant="ghost"
      type="button"
      role="checkbox"
      aria-checked={on}
      disabled={locked}
      onClick={() => onToggle(agent.principalId)}
      className="h-auto w-full min-w-0 justify-start gap-3 rounded-lg px-2.5 py-2 text-left font-normal text-(--foreground) hover:bg-(--surface-subtle) disabled:opacity-60"
    >
      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border ${
        on ? 'border-(--foreground) bg-(--foreground) text-(--background)' : 'border-(--muted-light)'
      }`}>
        {on ? <Check size={11} strokeWidth={3} /> : null}
      </span>
      <span className="flex size-7 shrink-0 items-center justify-center">
        <AgentCreature isDefault={agent.isDefault} agent={agent} size={28} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{agent.name}</span>
        <span className="block truncate text-[11px] text-(--muted-light)">
          {locked ? 'Already here' : agent.description || (agent.agentRole === 'personal_chief' ? 'Your personal chief of staff' : 'Agent')}
        </span>
      </span>
    </Button>
  )
}

/** Checkable agents, grouped Your agents / Workspace agents. */
export function ChannelAgentPicker({
  options,
  selected,
  locked = [],
  onToggle,
}: {
  options: ReturnType<typeof useChannelAgentOptions>
  selected: ReadonlySet<string>
  locked?: readonly string[]
  onToggle: (principalId: string) => void
}) {
  const lockedSet = new Set(locked)
  const group = (label: string, agents: WorkspaceAgentDirectoryItem[]) => agents.length ? (
    <div role="group" aria-label={label}>
      <p className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-(--muted)">{label}</p>
      {agents.map((agent) => (
        <AgentOption key={agent.principalId} agent={agent} checked={selected.has(agent.principalId)}
          locked={lockedSet.has(agent.principalId)} onToggle={onToggle} />
      ))}
    </div>
  ) : null
  return (
    <div className="max-h-72 overflow-y-auto rounded-xl border border-(--border) p-1">
      {options.loading ? (
        <div className="space-y-1 p-1" role="status" aria-label="Loading agents">
          {['w-28', 'w-36', 'w-24'].map((width) => (
            <div key={width} className="flex items-center gap-3 px-2 py-2" aria-hidden>
              <div className="ui-skeleton-line size-7 shrink-0 rounded-full" />
              <div className={`ui-skeleton-line h-3 ${width}`} />
            </div>
          ))}
        </div>
      ) : (
        <>
          {group('Your agents', options.personal)}
          {group('Workspace agents', options.workspace)}
        </>
      )}
    </div>
  )
}

export function toggleIn(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

/** Adds agents to a personal channel; people are never offered. */
export function AddChannelAgentsDialog({
  open,
  workspaceId,
  conversationId,
  channelName,
  memberPrincipalIds,
  onOpenChange,
  onAdded,
}: {
  open: boolean
  workspaceId: string
  conversationId: string
  channelName: string
  memberPrincipalIds: readonly string[]
  onOpenChange(open: boolean): void
  onAdded(): void
}) {
  const options = useChannelAgentOptions(open)
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const addParticipant = useMutation(api.collaboration.rooms.addParticipant)

  async function add() {
    if (selected.size === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      for (const principalId of selected) {
        await addParticipant({ workspaceId, conversationId: conversationId as Id<'conversations'>, principalId })
      }
      setSelected(new Set())
      onAdded()
      onOpenChange(false)
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : 'Could not add the agents.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogFrame
      open={open}
      onOpenChange={onOpenChange}
      title={`Add agents to #${channelName}`}
      description="They can read this channel's history and answer when you mention them."
      footer={(
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={() => void add()} disabled={busy || selected.size === 0}>
            {busy ? 'Adding…' : selected.size > 1 ? `Add ${selected.size} agents` : 'Add'}
          </Button>
        </>
      )}
    >
      <div className="mt-5">
        <ChannelAgentPicker options={options} selected={selected} locked={memberPrincipalIds}
          onToggle={(id) => setSelected((current) => toggleIn(current, id))} />
        {error ? <p className="mt-3 text-xs text-red-500">{error}</p> : null}
      </div>
    </DialogFrame>
  )
}
