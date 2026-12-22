'use client'

import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AppWindow, Blocks, Bot, Brain, CodeXml, Compass, Database, FileText, Globe, ImagePlay, Laptop, Link2, ListChecks, Loader2, Lock, Monitor, Search, Sparkles,
  Star, Trash2, Users, Workflow, Wrench, type LucideIcon,
} from 'lucide-react'
import { getEffectiveReasoningForModel } from '@overlay/chat-core'
import { filterModels, groupModelsByProvider, ModelProviderLogo, useFavoriteModelIds } from '@overlay/chat-react'
import { unstyledInput, unstyledTextarea } from '@overlay/ui/control-reset'
import { useAutosizeTextarea } from '@overlay/ui/hooks'
import { Button, Input, Textarea, toast } from '@overlay/ui/primitives'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import { useMemories } from '@/hooks/use-memories'
import { AGENT_TOOL_GROUPS } from '@/shared/agents/tool-groups'
import { MODEL_RECOMMENDATIONS } from '@/shared/ai/gateway/model-data'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import type { AgentSettingsPageKind } from '../lib/thread-panel-pages'
import { AgentAvatarOptions } from './AgentAvatarPicker'
import { AgentCheckInSetting, useAgentCheckIn } from './AgentCheckInSetting'
import { AgentComputerSection, MoveToWorkspaceDialog } from './AgentEditorForm'
import type { useAgentEditorController } from './AgentEditorPage'
import { SettingsChoice, SettingsEmpty, SettingsGroup, SettingsRow, SettingsSwitch } from '@/components/layout/SettingsList'

type Editor = ReturnType<typeof useAgentEditorController>

export const SETTINGS_PAGE_TITLES: Record<AgentSettingsPageKind, string> = {
  appearance: 'Appearance',
  model: 'Model',
  instructions: 'Instructions',
  tools: 'Tools',
  memories: 'Memories',
  'check-in': 'Daily check-in',
  access: 'Access',
}

const TOOLS: Record<string, { icon: LucideIcon; label?: string; hint?: string }> = {
  memory: { icon: Brain, label: 'Memory', hint: 'Remember facts across threads' },
  files: { icon: FileText, label: 'Files', hint: 'Read and write files and notes' },
  web_search: { icon: Globe, label: 'Web search', hint: 'Search and read the web' },
  code_mode: { icon: CodeXml, label: 'Code mode', hint: 'Run code in a temporary sandbox' },
  integrations: { icon: Link2, label: 'Connected apps', hint: 'Use the apps you have connected' },
  mcp: { icon: Blocks, label: 'MCP servers', hint: 'Use the MCP servers you have added' },
  skills: { icon: Sparkles, label: 'Skills', hint: 'Follow saved skills' },
  automations: { icon: Workflow, label: 'Automations', hint: 'Create and run automations' },
  tasks: { icon: ListChecks, label: 'Tasks', hint: 'Create and update tasks' },
  media: { icon: ImagePlay, label: 'Media generation', hint: 'Make images and videos' },
  computer: { icon: Monitor, label: 'Cloud computer', hint: 'Its own machine in the cloud' },
  local_computer: { icon: Laptop, label: 'Local computer', hint: 'Folders and commands on your computer' },
  apps: { icon: AppWindow, label: 'Apps', hint: 'Build and save mini apps' },
  apis: { icon: Database, label: 'Data and APIs', hint: 'Look up outside data' },
  browser: { icon: Compass, label: 'Your browser', hint: 'Tabs in your own Chrome' },
  agents: { icon: Bot, label: 'Agents', hint: 'Hand work to other agents' },
}

const visibleToolGroups = (computersAvailable: boolean) => (
  computersAvailable ? AGENT_TOOL_GROUPS : AGENT_TOOL_GROUPS.filter((group) => group.id !== 'computer')
)

export const enabledToolCount = ({ computersAvailable, form }: Pick<Editor, 'computersAvailable' | 'form'>) => (
  visibleToolGroups(computersAvailable).filter((group) => form.enabledToolGroups.has(group.id)).length
)

export function AgentSettingsPage({ kind, editor, onBlurSave }: { kind: AgentSettingsPageKind; editor: Editor; onBlurSave(): void }) {
  const { agent, form } = editor
  if (!agent || agent.canEdit === false) return null
  const agentName = form.name.trim() || agent.name
  switch (kind) {
    case 'appearance': return (
      <div className="rounded-[18px] bg-(--settings-group) p-4">
        <AgentAvatarOptions shape={form.avatarShape} color={form.avatarColor}
          onShapeChange={(shape) => { form.setAvatarShape(shape); form.markDirty() }}
          onColorChange={(color) => { form.setAvatarColor(color); form.markDirty() }} />
      </div>
    )
    case 'model': return <ModelPage editor={editor} />
    case 'instructions': return <InstructionsPage editor={editor} agentName={agentName} onBlurSave={onBlurSave} />
    case 'tools': return (
      <SettingsGroup>
        {visibleToolGroups(editor.computersAvailable).map((group) => {
          const { icon = Wrench, label = group.label, hint = group.description } = TOOLS[group.id] ?? {}
          return (
            <SettingsSwitch key={group.id} icon={icon} label={label} hint={hint} name={label}
              checked={form.enabledToolGroups.has(group.id)} onCheckedChange={() => form.toggleToolGroup(group.id)} />
          )
        })}
      </SettingsGroup>
    )
    case 'memories': return <MemoriesPage principalId={agent.principalId} agentName={agentName} />
    case 'check-in': return <CheckInPage agentId={agent.id} agentName={agentName} />
    case 'access': return <AccessPage editor={editor} agent={agent} />
  }
}

/** A plain search field on the settings' own surface. */
function ModelSearch({ value, onChange }: { value: string; onChange(value: string): void }) {
  return (
    <label className="flex h-10 shrink-0 items-center gap-2.5 rounded-full bg-(--settings-group) px-4 text-(--muted)">
      <Search size={15} strokeWidth={1.75} aria-hidden className="shrink-0" />
      <Input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder="Search models" aria-label="Search models"
        className={unstyledInput('min-w-0 flex-1 bg-transparent text-sm text-(--foreground) outline-none placeholder:text-(--muted)')} />
    </label>
  )
}

function ModelPage({ editor }: { editor: Editor }) {
  const { form, modelField } = editor
  const models = modelField.selectableTextModels
  const { favoriteIds, toggleFavorite } = useFavoriteModelIds(modelField.favoriteScope)
  const [query, setQuery] = useState('')
  const sections = useMemo(() => query.trim()
    ? [{ id: 'results', label: 'Results', models: filterModels(models, query), subscription: undefined }]
    : groupModelsByProvider(models, { favoriteIds, recommendedIds: MODEL_RECOMMENDATIONS.text }).filter((section) => section.models.length),
  [favoriteIds, models, query])
  const current = models.find((model) => model.id === form.modelId)
  const levels = current?.reasoningLevels?.filter((level) => level.value !== 'provider-default') ?? []
  const effort = current ? getEffectiveReasoningForModel(current, form.reasoning) ?? 'provider-default' : 'provider-default'

  return (
    <>
      <SettingsGroup>
        <SettingsRow leading={<ModelProviderLogo model={current ?? { provider: 'other' }} size={16} />} label={modelField.modelPickerLabel}
          hint={current?.connectionName} />
      </SettingsGroup>
      {levels.length ? (
        <SettingsGroup title="Effort" note="Higher effort takes longer and costs more.">
          {[{ value: 'provider-default' as const, label: 'Default' }, ...levels].map((level) => (
            <SettingsChoice key={level.value} label={level.label} selected={effort === level.value}
              onClick={() => form.setReasoning(level.value === 'provider-default' ? undefined : level.value)} />
          ))}
        </SettingsGroup>
      ) : null}
      <ModelSearch value={query} onChange={setQuery} />
      {sections.map((section) => {
        const recovery = section.models.find((model) => model.subscription?.unavailable && model.subscription.recoveryHref)
        return (
          <SettingsGroup key={section.id} title={section.label}
            meta={section.subscription ? <span className="shrink-0 text-xs">{section.subscription.scopeLabel}</span> : null}
            note={section.models.length === 0 ? 'No models match.' : recovery ? (
              <>
                {recovery.connectionName} needs to be reconnected. No alternate model will be used.{' '}
                <a href={recovery.subscription!.recoveryHref} className="text-(--foreground) underline underline-offset-2">Reconnect</a>
              </>
            ) : null}>
            {section.models.length ? section.models.map((model) => {
              const favorite = favoriteIds.includes(model.id)
              return (
                <SettingsChoice key={model.id} leading={<ModelProviderLogo model={model} size={16} />} label={model.name}
                  hint={section.subscription ? undefined : model.connectionName}
                  selected={model.id === form.modelId} disabled={model.subscription?.unavailable}
                  onClick={() => { form.setModelId(model.id); form.markDirty() }}
                  trailing={(
                    <Button variant="ghost" size="icon-xs" type="button" aria-pressed={favorite} onClick={() => toggleFavorite(model.id)}
                      aria-label={favorite ? `Remove ${model.name} from favorites` : `Add ${model.name} to favorites`}
                      className={favorite ? 'text-(--foreground)' : 'text-(--muted-light)'}>
                      <Star strokeWidth={1.75} fill={favorite ? 'currentColor' : 'none'} />
                    </Button>
                  )} />
              )
            }) : null}
          </SettingsGroup>
        )
      })}
      {modelField.textModelsLoading ? <p role="status" className="px-4 text-[13px] text-(--muted)">Loading models…</p> : null}
    </>
  )
}

function InstructionsPage({ editor, agentName, onBlurSave }: { editor: Editor; agentName: string; onBlurSave(): void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const { form } = editor
  useAutosizeTextarea(ref, form.instructions)
  return (
    <SettingsGroup note={`${agentName} follows these in every thread. Saved as you type.`}>
      <Textarea ref={ref} aria-label="Instructions" value={form.instructions} onBlur={onBlurSave}
        onChange={(event) => { form.setInstructions(event.target.value); form.markDirty() }}
        placeholder="Describe what this agent should do, how it should respond, and when it should stop."
        className={unstyledTextarea('block min-h-56 w-full resize-none overflow-hidden px-4 py-3.5 text-sm leading-[1.55] text-(--foreground) placeholder:text-(--muted)')} />
    </SettingsGroup>
  )
}

function MemoriesPage({ principalId, agentName }: { principalId: string; agentName: string }) {
  const memories = useMemories(principalId)
  const [deleting, setDeleting] = useState<string | null>(null)
  const remove = async (memoryId: string) => {
    setDeleting(memoryId)
    try {
      const response = await overlayAppClient.memory.deleteResponse({ memoryId })
      if (!response.ok) throw new Error()
    } catch {
      toast.error('Could not delete memory.')
    } finally {
      setDeleting(null)
    }
  }
  if (memories === undefined) return <p role="status" className="px-4 text-[13px] text-(--muted)">Loading memories…</p>
  if (!memories?.length) {
    return <SettingsEmpty icon={Brain} title="No memories yet" body={`What ${agentName} remembers from working with you shows up here.`} />
  }
  return (
    <SettingsGroup note={(
      <>
        What {agentName} remembers from working with you.{' '}
        <Link href={`/app/settings?section=memories&owner=${encodeURIComponent(principalId)}`} className="text-(--foreground) underline underline-offset-2">Open in Memories</Link>
      </>
    )}>
      {memories.map((memory) => (
        <SettingsRow key={memory.memoryId} label={<span className="whitespace-normal wrap-anywhere text-[13px] leading-[1.45]">{memory.fullContent ?? memory.content}</span>}
          trailing={memory.canDelete ? (
            <Button variant="ghost" size="icon-xs" type="button" aria-label="Delete memory" disabled={deleting !== null}
              onClick={() => void remove(memory.memoryId)} className="-mr-1 text-(--muted) hover:text-red-500">
              {deleting === memory.memoryId ? <Loader2 className="animate-spin" /> : <Trash2 strokeWidth={1.75} />}
            </Button>
          ) : null} />
      ))}
    </SettingsGroup>
  )
}

function CheckInPage({ agentId, agentName }: { agentId: string; agentName: string }) {
  const workspaceId = useOptionalWorkspace()?.activeWorkspaceId ?? null
  const { state } = useAgentCheckIn(workspaceId, agentId)
  if (!workspaceId) return null
  return <AgentCheckInSetting workspaceId={workspaceId} agentId={agentId} agentName={agentName} state={state} />
}

function AccessPage({ editor, agent }: { editor: Editor; agent: NonNullable<Editor['agent']> }) {
  const [confirming, setConfirming] = useState(false)
  const shared = (agent.visibility ?? 'workspace') === 'workspace'
  return (
    <>
      <SettingsGroup note={shared ? 'An agent shared with the workspace can’t be made private again.'
        : 'You can move it to the workspace later, but not back.'}>
        <SettingsChoice icon={Users} label="Workspace" hint="Anyone here can see and chat with it" selected={shared}
          onClick={() => { if (!shared) setConfirming(true) }} />
        <SettingsChoice icon={Lock} label="Only me" hint="Only you can see and chat with it" selected={!shared} disabled={shared} onClick={() => {}} />
      </SettingsGroup>
      <p className="-mt-2 px-4 text-xs leading-[1.45] text-(--muted)">
        In group chats it answers when someone mentions it or replies in its thread.
      </p>
      <MoveToWorkspaceDialog agent={agent} open={confirming} onClose={() => setConfirming(false)} onMoved={editor.movedToWorkspace} />
    </>
  )
}

/** Turning the agent's cloud computer on and off, under its live screen. Only for people who can edit the agent. */
export function ComputerSettings({ editor }: { editor: Editor }) {
  const { form, computer, agent } = editor
  const machine = computer.agentComputer
  const enabled = form.enabledToolGroups.has('computer')
  if (!editor.computersAvailable || editor.loading || !agent || agent.canEdit === false) return null
  if (!machine) {
    return enabled ? (
      <AgentComputerSection enabled computer={null} size={computer.computerSize}
        onSizeChange={(size) => { computer.setComputerSize(size); form.markDirty() }}
        currentUserId={computer.currentUserId} agentName={form.name}
        openBusy={computer.computerOpenBusy} lifecycleBusy={computer.computerLifecycleBusy}
        onOpenDesktop={() => void computer.openAgentComputer()} onControl={() => void computer.controlAgentComputer()}
        onTogglePower={() => void computer.toggleAgentComputerPower()} onDelete={() => void computer.deleteAgentComputer()}
        loadError={computer.computerLoadError} provisionError={computer.computerProvisionError} onRetryLoad={computer.retryComputerLoad} />
    ) : (
      <SettingsGroup note="Its own machine in the cloud, not your computer.">
        <SettingsSwitch icon={Monitor} label="Cloud computer" name="Cloud computer" checked={false} onCheckedChange={() => form.toggleToolGroup('computer')} />
      </SettingsGroup>
    )
  }
  const lifecycle = computer.computerLifecycleBusy
  const busy = lifecycle !== null || computer.computerOpenBusy
  const running = machine.status === 'ready'
  const power = running || machine.status === 'stopped'
  return (
    <SettingsGroup note={`${machine.name ?? 'Computer'} · ${machine.size}. Deleting it erases its disk for good.`}>
      {running ? (
        <SettingsRow label={computer.computerOpenBusy ? 'Opening…' : 'Open in a new window'} disabled={busy} onClick={() => void computer.openAgentComputer()} />
      ) : null}
      {power ? (
        <SettingsRow label={lifecycle === 'stop' ? 'Stopping…' : lifecycle === 'start' ? 'Starting…' : running ? 'Stop computer' : 'Start computer'}
          disabled={busy} onClick={() => void computer.toggleAgentComputerPower()} />
      ) : null}
      {power || machine.status === 'error' ? (
        <SettingsRow label={<span className="text-red-600 dark:text-red-400">{lifecycle === 'delete' ? 'Deleting…' : 'Delete computer'}</span>}
          disabled={busy} onClick={() => void computer.deleteAgentComputer()} />
      ) : null}
    </SettingsGroup>
  )
}
