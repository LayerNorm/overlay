'use client'

import { useState } from 'react'
import { BadgeCheck, MessageSquare, User } from 'lucide-react'
import type { WorkspaceAgentCreatureShape, WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { unstyledInput, unstyledTextarea } from '@overlay/ui/control-reset'
import { Button, Input, Textarea } from '@overlay/ui/primitives'
import { GroupedPanel, PanelHero } from '@/components/layout/GroupedPanel'
import { SettingsGroup, SettingsRow } from '@/components/layout/SettingsList'
import { AgentCreature } from '@/components/orb/Creature'
import { AgentAvatarPicker } from '@/features/agents/components/AgentAvatarPicker'
import { chiefRoleLabel } from '@/shared/agents/chief-identity'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { usePanelScope } from '@/hooks/use-panel-scope'

export function OrganizationAgentDetails({ agent, owner, onClose }: {
  agent: WorkspaceAgentDirectoryItem; owner: string; onClose(): void
}) {
  const [name, setName] = useState(agent.name)
  const [description, setDescription] = useState(agent.description ?? '')
  const [color, setColor] = useState(agent.avatarColor ?? '#9a97c4')
  const [shape, setShape] = useState<WorkspaceAgentCreatureShape>(agent.avatarShape ?? 'squircle')
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const editable = agent.agentRole === 'personal_chief' && agent.canEdit === true
  const href = useWorkspaceHref()
  const scope = usePanelScope()
  const open = href(agent.workspaceId, `/app/agents?agent=${encodeURIComponent(agent.id)}`, scope)
  const save = async () => {
    if (status === 'saving' || !name.trim()) return
    setStatus('saving')
    try {
      await overlayAppClient.agents.update(agent.workspaceId, agent.id, { name: name.trim(), description, avatarColor: color, avatarShape: shape })
      setStatus('saved')
    } catch { setStatus('error') }
  }
  return (
    <GroupedPanel label="Agent details" pageKey="agent" depth={0} title={name} titleAt={120} onBack={onClose} onClose={onClose} className="pt-9">
      <PanelHero
        avatar={editable
          ? <AgentAvatarPicker color={color} shape={shape} onColorChange={setColor} onShapeChange={setShape} size={84} />
          : <AgentCreature agent={agent} isDefault={agent.isDefault} size={84} />}
        title={name}
        subtitle={owner}
      />
      <SettingsGroup note={!editable && agent.agentRole === 'personal_chief' ? 'Only its owner can customize this Chief.' : undefined}>
        <SettingsRow icon={BadgeCheck} label="Role" value={chiefRoleLabel(agent)} />
        <SettingsRow icon={User} label="Owner" value={owner} />
        <SettingsRow icon={MessageSquare} label="Open agent" chevron href={open} />
      </SettingsGroup>
      {editable ? (
        <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void save() }}>
          <SettingsGroup title="Name">
            <Input aria-label="Name" value={name} onChange={(event) => { setName(event.target.value); setStatus('idle') }} maxLength={80} required className={unstyledInput(FIELD)} />
          </SettingsGroup>
          <SettingsGroup title="Description" note="Your name and avatar follow you across scopes. Owner, role, and permissions stay unchanged.">
            <Textarea aria-label="Description" rows={3} value={description} onChange={(event) => { setDescription(event.target.value); setStatus('idle') }} maxLength={240} className={unstyledTextarea(`${FIELD} resize-none [field-sizing:content]`)} />
          </SettingsGroup>
          <div className="flex items-center gap-3 px-1">
            <Button type="submit" size="sm" className="rounded-full px-3.5" disabled={status === 'saving' || !name.trim()}>{status === 'saving' ? 'Saving...' : 'Save appearance'}</Button>
            {status === 'saved' ? <p role="status" className="text-xs text-(--muted)">Appearance saved.</p> : null}
            {status === 'error' ? <p role="alert" className="text-xs text-red-600 dark:text-red-400">Could not save. Your changes are still here. Try again.</p> : null}
          </div>
        </form>
      ) : agent.description ? (
        <SettingsGroup title="Description">
          <p className="px-4 py-3 text-sm leading-[21px] text-(--foreground)">{agent.description}</p>
        </SettingsGroup>
      ) : null}
    </GroupedPanel>
  )
}

const FIELD = 'block w-full bg-transparent px-4 py-3 text-sm leading-[21px] text-(--foreground) outline-none'
