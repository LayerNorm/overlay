'use client'

import { unstyledButton } from '@overlay/ui/control-reset'
import { Bot, Settings } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import type { useRouter } from 'next/navigation'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { Button } from '@overlay/ui/primitives'
import { AppScreenBody, AppScreenHeader, AppScreenShell } from '@overlay/modules-react/shell'
import { AgentEditorPage, type useAgentEditorController } from './AgentEditorPage'
import { usesOverlayMark } from '@/shared/agents/chief-identity'
import { agentModeForViewer, agentsForMode } from '@/shared/agents/last-agent-by-workspace'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import type { useWorkspaceHref } from '@/hooks/use-workspace-href'

export function requestedAgentScope(agent: WorkspaceAgentDirectoryItem | null, viewerPrincipalId: string | null) {
  return agent ? agentModeForViewer(agent, viewerPrincipalId) : null
}

export function useRequestedAgentScopeRedirect(args: {
  agentId: string | null
  requestedAgent: WorkspaceAgentDirectoryItem | null
  scope: PanelScope
  requestedScope: PanelScope | null
  pathname: string
  search: string
  buildHref: ReturnType<typeof useWorkspaceHref>
  router: ReturnType<typeof useRouter>
}) {
  const { agentId, requestedAgent, scope, requestedScope, pathname, search, buildHref, router } = args
  useEffect(() => {
    if (!agentId || !requestedAgent || !requestedScope || requestedAgent.archivedAt || requestedScope === scope) return
    const current = `${pathname}${search ? `?${search}` : ''}${window.location.hash}`
    router.replace(buildHref(null, current, requestedScope))
  }, [agentId, buildHref, pathname, requestedAgent, requestedScope, router, scope, search])
}

/** The agent as its thread's header shows it, following a name or avatar while it is edited, before it saves. */
export function threadAgentIdentity(
  agent: WorkspaceAgentDirectoryItem | null,
  { agent: loaded, form }: Pick<ReturnType<typeof useAgentEditorController>, 'agent' | 'form'>,
) {
  const shown = agent && loaded?.id === agent.id && form.dirty
    ? { name: form.name.trim() || agent.name, avatarColor: form.avatarColor, avatarShape: form.avatarShape } : agent
  return { name: shown?.name ?? 'Agent', avatarColor: shown?.avatarColor, avatarShape: shown?.avatarShape, isDefault: usesOverlayMark(agent) }
}

export function AgentEditorPanel({
  mode,
  agentId,
  panelMode,
  onTogglePanelMode,
  onClose,
  onCreated,
  onArchived,
}: {
  mode: 'new' | 'edit'
  agentId: string | null
  panelMode: 'dialog' | 'side'
  onTogglePanelMode(): void
  onClose(): void
  onCreated(agent: WorkspaceAgentDirectoryItem): void
  onArchived(): void
}) {
  return (
    <AgentEditorPage
      mode={mode}
      agentId={mode === 'edit' ? (agentId ?? undefined) : undefined}
      presentation="panel"
      panelMode={panelMode}
      onTogglePanelMode={onTogglePanelMode}
      onClose={onClose}
      onCreated={onCreated}
      onArchived={onArchived}
    />
  )
}

export function AgentDirectoryScreen({
  loadingView,
  settingsButton,
  sideEditor,
  onRightPanelClose,
  activeWorkspaceId,
  directory,
  viewerPrincipalId,
  scope,
  resolving,
  error,
  loadError,
  onRetry,
  onCreate,
}: {
  /** Shown while the directory loads or resolves; this almost always ends in an agent's thread, so it is that thread's skeleton. */
  loadingView: ReactNode
  settingsButton: ReactNode
  sideEditor: ReactNode
  onRightPanelClose(): void
  activeWorkspaceId: string | null
  directory: WorkspaceAgentDirectoryItem[] | null
  viewerPrincipalId: string | null
  scope: PanelScope
  resolving: boolean
  error: string | null
  loadError: string | null
  onRetry(): void
  onCreate(): void
}) {
  const displayError = error ?? loadError
  const scopedDirectory = directory === null ? null : agentsForMode(directory, viewerPrincipalId, scope)
  const resolvingConversation = scopedDirectory !== null && scopedDirectory.length > 0 && !displayError
  const loading = activeWorkspaceId !== null && (directory === null || resolving || resolvingConversation)
  const empty = scopedDirectory !== null && scopedDirectory.length === 0 && !displayError

  if (loading) return loadingView

  return (
    <AppScreenShell
      header={<AppScreenHeader title="Agents" actions={settingsButton} />}
      rightPanel={sideEditor}
      rightPanelMode="docked"
      rightPanelWidth="lg"
      onRightPanelClose={onRightPanelClose}
    >
      <AppScreenBody className="flex min-h-full items-center justify-center p-6" padding="none">
        <div className="max-w-sm text-center">
          <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-(--surface-subtle) text-(--muted)">
            <Bot size={18} />
          </span>
          <h1 className="mt-4 text-sm font-medium text-(--foreground)">
            {displayError ? 'Could not open your agent' : 'Your agents work from here'}
          </h1>
          <p className="mt-1.5 text-xs leading-5 text-(--muted)">
            {displayError ?? (empty
              ? 'Create one for a new outcome.'
              : 'Select an agent to open its conversation, or create one for a new outcome.')}
          </p>
          {displayError ? (
            <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
              Retry
            </Button>
          ) : (
            <Button variant="secondary" size="sm" className="mt-4" onClick={onCreate}>
              Create agent
            </Button>
          )}
        </div>
      </AppScreenBody>
    </AppScreenShell>
  )
}

export function AgentSettingsButton({ hasAgent, active, onClick }: {
  hasAgent: boolean
  active: boolean
  onClick(): void
}) {
  return (
    <Button variant="ghost"
      type="button"
      aria-label={hasAgent ? 'Agent settings' : 'Create agent'}
      title={hasAgent ? 'Agent settings' : 'Create agent'}
      onClick={onClick}
      className={unstyledButton(`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-(--surface-subtle) hover:text-(--foreground) ${
        active ? 'bg-(--surface-subtle) text-(--foreground)' : 'text-(--muted)'
      }`)}
    >
      <Settings size={15} />
    </Button>
  )
}
