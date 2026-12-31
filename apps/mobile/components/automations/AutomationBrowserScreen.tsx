import React, { useRef, useState } from 'react'
import { createIdempotencyKey } from '@overlay/api-client'
import { Stack, useLocalSearchParams } from 'expo-router'
import type { AutomationRunSummary } from '@overlay/app-core'
import { api, type Id } from '../../services/convexClient'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useAuth } from '../../contexts/AuthContext'
import { getRequestWorkspaceId } from '../../services/appApi'
import {
  deleteAutomation,
  runAutomationNow,
  setAutomationEnabled,
} from '../../services/automationsService'
import { useResourceScope } from '../knowledge/ResourceScreens'
import {
  ResourcePage,
  ResourceState,
  RUN_TERMINAL,
} from '../knowledge/ResourceViews'
import { AutomationDetail, AutomationList } from './AutomationViews'
import { FeatureGate } from '../ui/FeatureGate'
import { RoomConfirmDialog, type RoomConfirmation } from '../chat/RoomSheets'
import { AutomationRunSheet } from './AutomationRunSheet'
import { EventAutomation, eventRuleState } from './EventAutomation'
import { AgentAvatar } from '../shell/AgentAvatar'
import { useAgentRecord } from '../../hooks/useAgentRecord'
import { useTheme } from '../../hooks/useTheme'
import { agentModelName } from '../../lib/agentModelName'
import { useMode } from '../../contexts/ModeContext'
import { archiveScopedItem, moveToWorkspace } from '../../services/scopeService'
import { moveToWorkspaceConfirmation } from '../../lib/moveToWorkspace'
import { errorText } from '../../lib/errorText'

export function AutomationBrowserScreen() {
  const { workspaceId, theme, router } = useResourceScope()
  const { isFeatureEnabled, chatModels } = useAppSession()
  const { isDark } = useTheme()
  const { session } = useAuth()
  const { id: routeId } = useLocalSearchParams<{ id?: string }>()
  const [selection, setSelection] = useState<{ scope: string | null; id: string | null } | null>(
    null,
  )
  const id = selection ? (selection.scope === workspaceId ? selection.id : null) : routeId || null
  // One that starts on an email is a record of its own kind; its id says so.
  const emailId = id?.startsWith('event:') ? id : null
  const timedId = emailId ? null : id
  const enabled = isFeatureEnabled('automations')
  // Automations follow the app's Workspace | Personal mode.
  const { mode } = useMode()
  const scope = enabled ? workspaceId : null
  const items = useLiveResource(
    api.automations.browse.list,
    scope ? { workspaceId: scope, includeAgentBound: true, view: mode } : null,
  )
  const emails = useLiveResource(api.automations.browse.eventRules, scope ? { workspaceId: scope } : null)
  const rule = emails.data?.find((row) => row._id === emailId)
  const detail = useLiveResource(
    api.automations.browse.get,
    scope && timedId ? { workspaceId: scope, automationId: timedId as Id<'automations'> } : null,
  )
  const runs = useLiveResource(
    api.automations.browse.runs,
    scope && timedId ? { workspaceId: scope, automationId: timedId as Id<'automations'> } : null,
  )
  const { agent } = useAgentRecord(scope, detail.data?.agentId ?? null)
  const active = runs.data?.find((run) => !RUN_TERMINAL.has(run.status))
  const steps = useLiveResource(
    api.automations.workflowEvents.watchWorkflowStepEvents,
    scope && active?.workflowRunId && session
      ? {
          workflowRunId: active.workflowRunId,
          userId: session.user.id,
          accessToken: session.accessToken,
        }
      : null,
    scope,
  )
  const [confirmation, setConfirmation] = useState<RoomConfirmation | null>(null)
  const [selectedRun, setSelectedRun] = useState<string | null>(null)
  const [tokens, setTokens] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const runRequest = useRef<{ workspaceId: string; id: string; key: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const selected = runs.data?.find((run) => run._id === selectedRun) ?? null
  async function action(operation: () => Promise<unknown>) {
    if (!workspaceId || getRequestWorkspaceId() !== workspaceId || busy) return
    const captured = workspaceId
    setBusy(true)
    setError(null)
    try {
      await operation()
    } catch (cause) {
      if (getRequestWorkspaceId() === captured)
        setError(errorText(cause, 'Could not update this automation.'))
    } finally {
      setBusy(false)
    }
  }
  const leave = () => {
    if (getRequestWorkspaceId() !== workspaceId) return
    if (selection) setSelection({ scope: workspaceId, id: null })
    else router.back()
  }
  if (!enabled) return <FeatureGate title="Automations are turned off" />
  return (
    <>
      <ResourcePage
        theme={theme}
        fill={!id && !emailId && items.data?.length === 0 && !(mode === 'personal' && emails.data?.length)}
        title={emailId ? rule?.name ?? '' : id ? detail.data?.name || detail.data?.title || '' : 'Automations'}
        // Opened from somewhere else, such as an agent: the system back button returns there.
        onBack={
          id && selection
            ? () => {
                setSelection({ scope: workspaceId, id: null })
                setError(null)
              }
            : undefined
        }
      >
        {emailId ? (
          rule && scope ? <EventAutomation workspaceId={scope} rule={rule} onGone={leave} /> : (
            <ResourceState theme={theme} loading={emails.loading || !scope} error={emails.error || (emails.data ? 'This automation is no longer available.' : undefined)} onRetry={emails.retry} />
          )
        ) : id ? (
          detail.data ? (
            <>
              <AutomationDetail
                theme={theme}
                item={detail.data}
                runs={runs.data ?? []}
                step={steps.data?.at(-1)?.stepName}
                agent={{
                  name: detail.data.agentId ? agent?.name ?? 'Agent' : 'Overlay',
                  picture: detail.data.agentId && !agent ? undefined : <AgentAvatar agent={(detail.data.agentId ? agent : null) ?? { name: 'Overlay', isDefault: true }} dark={isDark} foreground={theme.foreground as string} size={24} />,
                }}
                model={detail.data.agentId ? 'The agent’s model' : detail.data.modelId ? agentModelName(detail.data.modelId, chatModels) : 'Auto'}
                onAgent={!detail.data.agentId ? undefined : () => router.push({ pathname: '/agent/[id]', params: { id: detail.data!.agentId! } })}
                onModel={detail.data.agentId ? undefined : () => router.push({ pathname: '/automation-model', params: { id } })}
                onArchive={() => void action(async () => {
                  await archiveScopedItem('automations', id)
                  leave()
                })}
                busy={busy}
                onRun={() => {
                  void action(async () => {
                    if (runRequest.current?.workspaceId !== workspaceId || runRequest.current.id !== id)
                      runRequest.current = { workspaceId: workspaceId!, id, key: createIdempotencyKey() }
                    const key = runRequest.current.key
                    const result = await runAutomationNow(id, key)
                    if (result.ok === false || result.error)
                      throw new Error(result.error || result.message || 'Could not start run.')
                    if (runRequest.current?.key === key) runRequest.current = null
                    if (
                      getRequestWorkspaceId() === workspaceId &&
                      result.runId &&
                      result.approvalToken
                    )
                      setTokens((current) => ({
                        ...current,
                        [result.runId!]: result.approvalToken!,
                      }))
                  })
                }}
                onToggle={() => {
                  void action(() => setAutomationEnabled(id, detail.data?.enabled === false))
                }}
                onOpenRun={(run) => setSelectedRun(run._id)}
              />
              {runs.error || steps.error ? (
                <ResourceState
                  theme={theme}
                  error={runs.error || steps.error}
                  onRetry={() => {
                    runs.retry()
                    steps.retry()
                  }}
                />
              ) : null}
            </>
          ) : (
            <ResourceState
              theme={theme}
              loading={detail.loading || !scope}
              error={
                detail.error ||
                (detail.data === null ? 'This automation is no longer available.' : undefined)
              }
              onRetry={detail.retry}
            />
          )
        ) : items.data ? (
          <AutomationList
            items={items.data}
            // They belong to one person, so they show with that person's own.
            emails={mode === 'personal' ? emails.data?.map((row) => ({ id: row._id, name: row.name, enabled: row.enabled, detail: eventRuleState(row) })) : undefined}
            onOpen={(next) => {
              setSelection({ scope: workspaceId, id: next })
              setError(null)
            }}
            onNew={() => router.push('/automation-edit')}
          />
        ) : (
          <ResourceState
            theme={theme}
            loading={items.loading || !scope}
            error={
              items.error ||
              (items.data === null ? 'Automations are unavailable in this workspace.' : undefined)
            }
            onRetry={items.retry}
          />
        )}
        {error ? <ResourceState theme={theme} error={error} /> : null}
      </ResourcePage>
      {id && detail.data ? (
        <Stack.Toolbar placement="right">
          <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Automation options">
            <Stack.Toolbar.MenuAction icon="pencil" onPress={() => router.push({ pathname: '/automation-edit', params: { id } })}>
              Edit
            </Stack.Toolbar.MenuAction>
            {detail.data.scope !== 'workspace' ? (
              <Stack.Toolbar.MenuAction
                icon="building.2"
                onPress={() => {
                  const automation = detail.data
                  if (!automation) return
                  const confirmation = moveToWorkspaceConfirmation(automation.name || automation.title || 'this automation', () =>
                    void action(() => moveToWorkspace('automations', id, { withAgent: Boolean(automation.agentId) })),
                  )
                  setConfirmation(
                    automation.agentId
                      ? { ...confirmation, message: `${confirmation.message} If its agent is yours and only you can use it, the agent moves too.` }
                      : confirmation,
                  )
                }}
              >
                Move to workspace
              </Stack.Toolbar.MenuAction>
            ) : null}
            <Stack.Toolbar.Menu inline title="">
              <Stack.Toolbar.MenuAction
                icon="trash"
                destructive
                onPress={() =>
                  setConfirmation({
                    title: `Delete “${detail.data?.name || detail.data?.title || 'this automation'}”?`,
                    message: 'Its schedule and run history will be removed. This can’t be undone.',
                    label: 'Delete automation',
                    destructive: true,
                    run: () =>
                      void action(async () => {
                        await deleteAutomation(id)
                        leave()
                      }),
                  })
                }
              >
                Delete
              </Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar>
      ) : null}
      <RoomConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />
      <AutomationRunSheet
        key={`${workspaceId}:${id}:${selectedRun}`}
        visible={Boolean(selected)}
        automationId={id ?? ''}
        run={selected as AutomationRunSummary | null}
        approvalToken={
          selectedRun
            ? (tokens[selected?.workflowRunId ?? selectedRun] ?? tokens[selectedRun])
            : null
        }
        onClose={() => setSelectedRun(null)}
        onOpenChat={(conversationId) => {
          setSelectedRun(null)
          // An agent's automation reports in one of that agent's threads.
          router.push({ pathname: detail.data?.agentId ? '/dm/[id]' : '/chat/[id]', params: { id: conversationId } })
        }}
        onChanged={() => {}}
      />
    </>
  )
}
