import React from 'react'
import { Alert } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import type { FunctionReturnType } from 'convex/server'
import { formatRunTime } from '../../../../src/shared/automations/schedule-draft'
import { useAgentRecord } from '../../hooks/useAgentRecord'
import { useTheme } from '../../hooks/useTheme'
import type { api } from '../../services/convexClient'
import { changeEventAutomation } from '../../services/automationsService'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { Group, GroupRow } from '../ui/Grouped'
import { confirmRemoval, useChange } from '../ui/SettingsPage'

export type EventRule = FunctionReturnType<typeof api.automations.browse.eventRules>[number]

const RESULTS: Record<string, string> = {
  queued: 'Waiting', running: 'Reading the email', writing: 'Saving a draft', drafted: 'Draft saved',
  review: 'Needs you', ignored: 'Skipped', blocked: 'Stopped',
}

export const eventRuleState = (rule: EventRule) => rule.state === 'pending' ? 'Connecting…' : rule.enabled ? 'When an email arrives' : 'Paused'

/** An automation that starts when an email arrives: pause it, change it, see its runs, or delete it. */
export function EventAutomation({ workspaceId, rule, onGone }: { workspaceId: string; rule: EventRule; onGone: () => void }) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  const { agent } = useAgentRecord(workspaceId, rule.agentId)
  const { change, shown } = useChange()
  const edit = () => router.push({ pathname: '/automation-edit', params: { id: rule._id } })
  const thread = rule.conversationId ? () => router.push({ pathname: '/dm/[id]', params: { id: rule.conversationId! } }) : undefined
  const save = async (operation: 'pause' | 'resume' | 'delete') => {
    const { warning } = await changeEventAutomation(rule, { operation })
    if (warning) Alert.alert(operation === 'delete' ? 'Deleted' : 'Paused', 'No more drafts will be made. Your email service may still send notifications for a while.')
  }
  const remove = () => confirmRemoval({
    title: `Delete “${rule.name}”?`, detail: 'Its thread and the drafts it made stay.', action: 'Delete', failed: 'Not deleted',
    run: async () => { await save('delete'); onGone() },
  })
  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="Automation options">
          <Stack.Toolbar.MenuAction icon="pencil" onPress={edit}>Edit</Stack.Toolbar.MenuAction>
          <Stack.Toolbar.Menu inline title="">
            <Stack.Toolbar.MenuAction icon="trash" destructive onPress={remove}>Delete</Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        </Stack.Toolbar.Menu>
      </Stack.Toolbar>
      <Group label="Starts">
        <GroupRow symbol="envelope" title="When an email arrives" detail={rule.email} />
        <GroupRow symbol="power" title="On" on={shown('on', rule.enabled)} disabled={rule.state === 'pending'} onToggle={on => void change('on', on, () => save(on ? 'resume' : 'pause'))} />
      </Group>
      <Group label="What it does" hint="Replies are saved as drafts in Gmail. Nothing is sent on its own.">
        <T selectable style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 24, paddingHorizontal: 16, paddingVertical: 14 }}>{rule.instructions}</T>
      </Group>
      <Group label="Who does it">
        <GroupRow
          picture={agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground as string} size={24} /> : undefined}
          symbol="person.crop.circle"
          title={agent?.name ?? 'Agent'}
          onPress={() => router.push({ pathname: '/agent/[id]', params: { id: rule.agentId } })}
        />
        {thread ? <GroupRow symbol="text.bubble" title="Open its thread" onPress={thread} /> : null}
      </Group>
      <Group label="Past runs" inset={16}>
        {rule.recent.length ? rule.recent.map(run => (
          <GroupRow key={run.id} title={formatRunTime(run.at)} detail={RESULTS[run.state] ?? run.state} onPress={thread} />
        )) : <T style={{ color: theme.muted, fontSize: 16, lineHeight: 22, paddingHorizontal: 16, paddingVertical: 15 }}>It hasn’t run yet.</T>}
      </Group>
    </>
  )
}
