'use client'

import { useState, type ReactNode } from 'react'
import {
  Brain, CalendarCheck, Cpu, Folder, GitBranch, GitCompare, ListChecks, Lock, Monitor, ScrollText, Users, Wrench, ShieldCheck,
  type LucideIcon,
} from 'lucide-react'
import type { WorkspaceThreadPullRequest } from '@overlay/workspace-contracts'
import { ConfirmDialog } from '@overlay/ui/overlays'
import { useLocalThreadsBridge } from '@/components/desktop/useLocalThreads'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import { useOwnModels } from '@/components/desktop/usePrivateModel'
import { useConversationFiles } from '@/hooks/use-file-tree'
import { useMemories } from '@/hooks/use-memories'
import type { ThreadPanelKind } from '@/shared/agents/agent-right-sidebar-preferences'
import { openAgentModelChoice } from '../lib/agent-model-choice'
import { useThreadActivity } from '../lib/useThreadActivity'
import type { AgentSettingsPageKind } from '../lib/thread-panel-pages'
import { useAgentCheckIn } from './AgentCheckInSetting'
import type { useAgentEditorController } from './AgentEditorPage'
import { resolveOverlayPermissionModeSelection } from './AgentEditorForm'
import { AgentSettingsHero } from './AgentSettingsHero'
import { chosenEffort } from './AgentModelPages'
import { enabledToolCount } from './AgentSettingsPages'
import { SettingsGroup, SettingsRow, SettingsSwitch } from '@/components/layout/SettingsList'
import { LineCounts, planState } from './ThreadPanel.parts'

type Editor = ReturnType<typeof useAgentEditorController>

export type ThreadComputerStatus = 'running' | 'starting' | 'asleep' | 'none' | 'unavailable'

const COMPUTER_STATUS: Record<Exclude<ThreadComputerStatus, 'unavailable'>, { label: string; dot?: string }> = {
  running: { label: 'Running', dot: 'bg-green-600 dark:bg-green-400' },
  starting: { label: 'Starting', dot: 'bg-amber-500' },
  asleep: { label: 'Asleep' },
  none: { label: 'None' },
}

type OpenPage = (kind: AgentSettingsPageKind | ThreadPanelKind) => void

/** The agent's settings: what it is, how it works, and what it has done in this thread, each row opening a page. */
export function AgentSettingsHome({ editor, conversationId, panels, computerStatus, pullRequests, handoffCount, onOpen, onBlurSave }: {
  editor: Editor
  /** null in a private thread, whose id must never reach a Convex query. */
  conversationId: string | null
  panels: readonly ThreadPanelKind[]
  computerStatus: ThreadComputerStatus
  pullRequests: readonly WorkspaceThreadPullRequest[]
  handoffCount: ReactNode
  onOpen: OpenPage
  onBlurSave(): void
}) {
  const { agent } = editor
  const loading = editor.loading || editor.computer.initialLoading
  const canEdit = !loading && agent !== null && agent.canEdit !== false
  const custom = !agent?.agentRole || agent.agentRole === 'agent'
  const shared = (agent?.visibility ?? editor.form.visibility) === 'workspace'
  const computer = computerStatus === 'unavailable' ? null : COMPUTER_STATUS[computerStatus]
  const accessValue = shared ? 'Workspace' : 'Only me'
  return (
    <>
      <AgentSettingsHero editor={editor} onEditAppearance={() => onOpen('appearance')} onBlurSave={onBlurSave} />
      {loading ? <div role="status" aria-label="Loading settings" className="ui-skeleton-line h-[184px] shrink-0 rounded-[18px]" />
        : canEdit ? <EditableSettings editor={editor} onOpen={onOpen} />
          : (
            <SettingsGroup note={agent?.agentRole === 'personal_chief' ? `Only its owner can change ${agent.name}.`
              : `You don’t have permission to change ${agent?.name ?? 'this agent'}.`}>
              <SettingsRow icon={Cpu} label="Model" value={<span className="truncate">{editor.modelField.modelPickerLabel}</span>} />
            </SettingsGroup>
          )}
      {computer || (!loading && custom) ? (
        <SettingsGroup>
          {computer ? (
            <SettingsRow icon={Monitor} label="Cloud computer" chevron onClick={() => onOpen('computer')}
              value={<>{computer.dot ? <span aria-hidden className={`size-[7px] rounded-full ${computer.dot}`} /> : null}{computer.label}</>} />
          ) : null}
          {loading || !custom ? null : (
            <SettingsRow icon={shared ? Users : Lock} label="Access" value={accessValue}
              {...(canEdit ? { chevron: true, onClick: () => onOpen('access') } : {})} />
          )}
        </SettingsGroup>
      ) : null}
      <ThisThread conversationId={conversationId} panels={panels} pullRequests={pullRequests} handoffCount={handoffCount} onOpen={onOpen} />
      {canEdit && agent && !editor.isDefaultMaster ? (
        <SettingsGroup note="It leaves rooms and teams. Its message history stays.">
          <SettingsRow label={<span className="block text-center text-red-600 dark:text-red-400">Archive {agent.name}</span>}
            disabled={editor.busy} onClick={() => void editor.archiveAgent()} />
        </SettingsGroup>
      ) : null}
    </>
  )
}

function EditableSettings({ editor, onOpen }: { editor: Editor; onOpen: OpenPage }) {
  const { form, agent, modelField } = editor
  const workspaceId = useOptionalWorkspace()?.activeWorkspaceId ?? null
  const checkIn = useAgentCheckIn(workspaceId, agent?.id ?? null)
  const [confirming, setConfirming] = useState(false)
  const setMode = (mode: 'ask' | 'auto') => { form.setPermissionMode(mode); form.markDirty() }
  const auto = form.permissionMode === 'auto'
  const name = form.name.trim() || agent?.name || 'this agent'
  // On Free in the desktop app, one of the person's own models may run instead of the saved one.
  const bridge = useLocalThreadsBridge()
  const own = useOwnModels(bridge, workspaceId ?? '')
  const modelName = bridge && own.runs(form.modelId) !== form.modelId ? own.nameOf(form.modelId) : modelField.modelPickerLabel
  const effort = chosenEffort(modelField.selectableTextModels.find((model) => model.id === form.modelId), form.reasoning)
  return (
    <>
      <SettingsGroup>
        {modelField.needsModel && agent ? (
          <SettingsRow icon={Cpu} label="Model" chevron onClick={() => openAgentModelChoice(agent.id)}
            value={<><span aria-hidden className="size-[7px] rounded-full bg-amber-500" />Choose a model</>} />
        ) : (
          <SettingsRow icon={Cpu} label="Model" value={<span className="truncate">{modelName}{effort ? `, ${effort}` : ''}</span>} chevron onClick={() => onOpen('model')} />
        )}
        <SettingsRow icon={ScrollText} label="Instructions" chevron onClick={() => onOpen('instructions')}
          value={<span className="truncate">{form.instructions.trim().split('\n')[0] || 'None'}</span>} />
        <SettingsRow icon={Wrench} label="Tools" value={`${enabledToolCount(editor)} on`} chevron onClick={() => onOpen('tools')} />
        {agent?.principalId ? <MemoriesRow principalId={agent.principalId} onOpen={onOpen} /> : null}
        {checkIn.state ? <SettingsRow icon={CalendarCheck} label="Daily check-in" value={checkIn.summary} chevron onClick={() => onOpen('check-in')} /> : null}
      </SettingsGroup>
      <SettingsGroup note={auto ? 'Runs everything without asking, including in automations.'
        : 'Asks before typing, terminal commands, risky clicks and app actions.'}>
        <SettingsSwitch icon={ShieldCheck} label="Act without asking" name="Act without asking" checked={auto}
          onCheckedChange={(next) => {
            const selection = resolveOverlayPermissionModeSelection(form.permissionMode, next ? 'auto' : 'ask', false)
            if (selection.confirmationRequired) setConfirming(true)
            else setMode(selection.mode)
          }} />
      </SettingsGroup>
      <ConfirmDialog
        isOpen={confirming}
        title={`Let ${name} act without asking?`}
        description="It will type, run commands, click and use apps without your approval, including in automations."
        confirmLabel="Allow"
        destructive={false}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setMode(resolveOverlayPermissionModeSelection(form.permissionMode, 'auto', true).mode)
          setConfirming(false)
        }}
      />
    </>
  )
}

function MemoriesRow({ principalId, onOpen }: { principalId: string; onOpen: OpenPage }) {
  const memories = useMemories(principalId)
  return (
    <SettingsRow icon={Brain} label="Memories" value={memories ? memories.length || 'None' : undefined} chevron onClick={() => onOpen('memories')} />
  )
}

const THREAD_ROWS: Record<Exclude<ThreadPanelKind, 'computer'>, { label: string; icon: LucideIcon }> = {
  files: { label: 'Files', icon: Folder },
  changes: { label: 'Changes', icon: GitCompare },
  progress: { label: 'Progress', icon: ListChecks },
  assignments: { label: 'Assignments', icon: GitBranch },
}

function ThisThread({ conversationId, panels, pullRequests, handoffCount, onOpen }: {
  conversationId: string | null
  panels: readonly ThreadPanelKind[]
  pullRequests: readonly WorkspaceThreadPullRequest[]
  handoffCount: ReactNode
  onOpen: OpenPage
}) {
  const { plans, edits, totals } = useThreadActivity()
  const added = totals?.added ?? edits.reduce((sum, edit) => sum + edit.added, 0)
  const removed = totals?.removed ?? edits.reduce((sum, edit) => sum + edit.removed, 0)
  const row = (kind: keyof typeof THREAD_ROWS) => ({ ...THREAD_ROWS[kind], chevron: true, onClick: () => onOpen(kind) })
  return (
    <SettingsGroup title="This thread">
      {conversationId && panels.includes('files') ? <FilesRow conversationId={conversationId} {...row('files')} /> : null}
      <SettingsRow {...row('changes')} value={edits.length ? <LineCounts added={added} removed={removed} />
        : pullRequests.length ? `${pullRequests.length} ${pullRequests.length === 1 ? 'pull request' : 'pull requests'}` : 'None'} />
      <SettingsRow {...row('progress')} value={plans[0] ? planState(plans[0]) : 'None'} />
      {panels.includes('assignments') ? <SettingsRow {...row('assignments')} value={handoffCount} /> : null}
    </SettingsGroup>
  )
}

type LinkRow = { label: string; icon: LucideIcon; chevron: boolean; onClick(): void }

function FilesRow({ conversationId, ...row }: LinkRow & { conversationId: string }) {
  const files = useConversationFiles(conversationId)
  return <SettingsRow {...row} value={files ? files.length || 'None' : undefined} />
}
