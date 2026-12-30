import React, { useEffect, useState } from 'react'
import { Alert } from 'react-native'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import type { WorkspaceOperationalMetrics, WorkspaceSharingPolicy } from '@overlay/workspace-contracts'
import { WORKSPACE_POLICY_TOGGLES, policyTogglePatch, policyToggleValues, type WorkspacePolicyToggleKey } from '../../../../src/shared/workspaces/policy-toggles'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { errorText } from '../../lib/errorText'
import { exportWorkspaceAudit, loadOperationalMetrics, loadSharingPolicy, updateSharingPolicy } from '../../services/workspaceManagementService'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { Group, GroupRow, Hint } from '../ui/Grouped'
import { PageLoading, SettingsPage, useChange } from '../ui/SettingsPage'

const GROUPS: Array<{ title: string; keys: WorkspacePolicyToggleKey[] }> = [
  { title: 'What members can do', keys: ['membersCanEditExtensions', 'membersCanEditContent', 'memberCanMoveScope', 'membersCanTopUp'] },
  { title: 'People, channels and agents', keys: ['memberCanInvite', 'memberCanCreateChannels', 'memberCanCreateAgents'] },
  { title: 'Links and history', keys: ['publicLinksEnabled', 'legalHold'] },
]

/** The web's labels for these are sentences too long for a phone. The group's title says who they are about. */
const SHORT: Partial<Record<WorkspacePolicyToggleKey, string>> = {
  membersCanEditExtensions: 'Share skills and connections',
  membersCanEditContent: 'Share notes, files and automations',
  memberCanMoveScope: 'Move things to and from Personal',
  membersCanTopUp: 'Add usage',
}

/** Workspace › Rules: what members may do here. Everyone can read them; owners and admins change them. */
export function RulesPage() {
  const { activeWorkspaceId: id } = useWorkspace()
  const [loaded, setLoaded] = useState<{ workspaceId: string; policy: WorkspaceSharingPolicy; canManage: boolean } | null>(null)
  const [metrics, setMetrics] = useState<WorkspaceOperationalMetrics | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [exporting, setExporting] = useState(false)
  const { change, shown } = useChange()
  useEffect(() => {
    if (!id) return
    let active = true
    loadSharingPolicy(id)
      .then((result) => {
        if (!active) return
        setLoaded({ workspaceId: id, ...result })
        if (result.canManage) void loadOperationalMetrics(id).then((next) => { if (active) setMetrics(next) }).catch(() => undefined)
      })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [id, attempt])
  if (failed) return <SettingsPage title="Rules" fill><CreatureEmpty title="Could not load the rules" detail="Check your connection and try again." shape="cloud" color="#94a3b8" action="Try again" onAction={() => { setFailed(false); setAttempt((count) => count + 1) }} /></SettingsPage>
  if (!id || loaded?.workspaceId !== id) return <SettingsPage title="Rules"><PageLoading /></SettingsPage>
  const { policy, canManage } = loaded
  const values = policyToggleValues(policy)
  const flip = (key: WorkspacePolicyToggleKey, on: boolean) => change(key, on, async () => {
    const result = await updateSharingPolicy(id, policyTogglePatch(key, on))
    setLoaded((current) => current?.workspaceId === id ? { workspaceId: id, ...result } : current)
  })
  const exportAudit = async () => {
    if (exporting) return
    setExporting(true)
    try {
      const file = new File(Paths.cache, `workspace-audit-${Date.now()}.ndjson`)
      file.write(await exportWorkspaceAudit(id))
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'application/x-ndjson' })
    } catch (reason) {
      Alert.alert('Could not export the history', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setExporting(false)
    }
  }
  return (
    <SettingsPage title="Rules">
      {canManage ? null : <Hint>Only owners and admins can change these.</Hint>}
      {GROUPS.map((group) => (
        <Group key={group.title} label={group.title} inset={16}>
          {WORKSPACE_POLICY_TOGGLES.filter((rule) => group.keys.includes(rule.key)).sort((a, b) => group.keys.indexOf(a.key) - group.keys.indexOf(b.key)).map((rule) => (
            <GroupRow key={rule.key} title={SHORT[rule.key] ?? rule.label} on={shown(rule.key, values[rule.key])} disabled={!canManage} onToggle={(on) => void flip(rule.key, on)} />
          ))}
        </Group>
      ))}
      <Group inset={16}>
        <GroupRow title="Channel history" value={policy.channelRetentionDays ? `${policy.channelRetentionDays} days` : 'Kept forever'} />
        {canManage ? <GroupRow title={exporting ? 'Exporting…' : 'Export the workspace’s history'} chevron={false} disabled={exporting} onPress={() => void exportAudit()} /> : null}
      </Group>
      {metrics ? (
        <Group label="Health" inset={16}>
          <GroupRow title="Events waiting" value={String(metrics.outboxPendingEvents)} />
          <GroupRow title="Failed deliveries" value={String(metrics.failedDeliveries)} />
          <GroupRow title="Agent runs waiting" value={String(metrics.agentRunsQueued)} />
          <GroupRow title="Agent runs failed" value={String(metrics.agentRunsFailed)} />
          <GroupRow title="Access refused" value={String(metrics.authorizationDenials)} />
          <GroupRow title="Invitations failed" value={String(metrics.invitationFailures)} />
        </Group>
      ) : null}
    </SettingsPage>
  )
}
