import React, { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, ScrollView } from 'react-native'
import { formatAutomationRunError, type AutomationRunSummary } from '@overlay/app-core'
import { formatRunTime } from '../../../../src/shared/automations/schedule-draft'
import { useTheme } from '../../hooks/useTheme'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { approveAutomationRun, cancelAutomationRun, retryAutomationRun, subscribeAutomationRuns } from '../../services/automationsService'
import { RUN_TERMINAL } from '../knowledge/ResourceViews'
import { T } from '../shell/primitives'
import { Group, GroupRow } from '../ui/Grouped'
import { NativePageSheet } from '../ui/NativePageSheet'
import { runLabel } from './AutomationViews'
import { errorText } from '../../lib/errorText'

type Action = 'cancel' | 'retry' | 'approve' | 'deny'

/** How one run went, and what can be done about it. */
export function AutomationRunSheet({ visible, automationId, run: opened, approvalToken, onClose, onOpenChat, onChanged }: {
  visible: boolean
  automationId: string
  run: AutomationRunSummary | null
  /** Present when this client triggered the run and the graph asked for approval. */
  approvalToken?: string | null
  onClose: () => void
  onOpenChat: (conversationId: string) => void
  onChanged: () => void
}): React.ReactElement {
  const { theme } = useTheme()
  const { activeWorkspaceId } = useWorkspace()
  const [live, setLive] = useState<AutomationRunSummary | null>(null)
  const [acting, setActing] = useState<Action | null>(null)
  const runId = opened?._id
  const run = live && live._id === runId ? live : opened

  useEffect(() => {
    if (!visible || !runId || !activeWorkspaceId) return
    let active = true
    let stop: (() => void) | undefined
    // The run as it was opened stays on screen if live updates are not available.
    try {
      stop = subscribeAutomationRuns(activeWorkspaceId, automationId, (rows) => {
        const row = rows.find((item) => item._id === runId)
        if (active && row) setLive(row)
      }, () => {})
    } catch {}
    return () => { active = false; stop?.() }
  }, [visible, runId, automationId, activeWorkspaceId])

  const act = useCallback(async (kind: Action) => {
    if (!runId) return
    setActing(kind)
    try {
      if (kind === 'cancel') await cancelAutomationRun(automationId, runId)
      else if (kind === 'retry') await retryAutomationRun(automationId, runId)
      else if (approvalToken) await approveAutomationRun(automationId, { token: approvalToken, approved: kind === 'approve' })
      onChanged()
    } catch (error) {
      Alert.alert('That didn’t work', errorText(error, 'Try again.'))
    } finally {
      setActing(null)
    }
  }, [runId, automationId, approvalToken, onChanged])

  const finished = run ? RUN_TERMINAL.has(run.status) : false
  const failed = run?.status === 'failed' || run?.status === 'dead_letter'
  const error = failed ? formatAutomationRunError(run?.errorMessage ?? run?.error) : null
  const conversationId = run?.conversationId
  const busy = acting !== null
  return (
    <NativePageSheet title={run ? formatRunTime(run.startedAt ?? run.scheduledFor ?? run.createdAt) : 'Run'} visible={visible} onClose={onClose}>
      <ScrollView contentContainerStyle={{ gap: 22, paddingTop: 8, paddingBottom: 24 }}>
        {run ? (
          <>
            <Group>
              {finished
                ? <GroupRow symbol={failed ? 'exclamationmark.circle' : run.status === 'cancelled' || run.status === 'skipped' ? 'minus.circle' : 'checkmark.circle'} title={failed ? 'Did not finish' : runLabel(run)} />
                : <GroupRow picture={<ActivityIndicator size="small" color={theme.muted as string} />} title={run.waitingForOwner || approvalToken ? 'Waiting for you' : 'Running now'} />}
              {error ? <T selectable style={{ color: theme.foreground, fontSize: 16, lineHeight: 23, paddingHorizontal: 16, paddingVertical: 14 }}>{error}</T> : null}
              {conversationId ? <GroupRow symbol="bubble.left" title="Open chat" onPress={() => onOpenChat(conversationId)} /> : null}
            </Group>
            {run.resultSummary ? (
              <Group label="What it made">
                <T selectable style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 24, paddingHorizontal: 16, paddingVertical: 14 }}>{run.resultSummary}</T>
              </Group>
            ) : null}
            {!finished && approvalToken ? (
              <Group hint="It stopped to ask you before going on.">
                <GroupRow symbol="checkmark" title="Let it continue" chevron={false} disabled={busy} onPress={() => void act('approve')} />
                <GroupRow symbol="xmark" title="Don’t continue" chevron={false} disabled={busy} onPress={() => void act('deny')} />
              </Group>
            ) : null}
            {!finished ? (
              <Group><GroupRow symbol="stop" title="Stop this run" destructive chevron={false} disabled={busy} onPress={() => void act('cancel')} /></Group>
            ) : failed || run.status === 'cancelled' ? (
              <Group><GroupRow symbol="arrow.clockwise" title="Try again" chevron={false} disabled={busy} onPress={() => void act('retry')} /></Group>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </NativePageSheet>
  )
}
