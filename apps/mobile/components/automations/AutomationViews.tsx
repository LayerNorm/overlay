import React from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Stack } from 'expo-router'
import { formatAutomationRunError, type AutomationRunSummary, type AutomationSummary } from '@overlay/app-core'
import { formatRunTime } from '../../../../src/shared/automations/schedule-draft'
import type { Theme } from '../../constants/theme'
import { formatSchedule } from '../../lib/automationSchedule'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { readableStep, RUN_TERMINAL } from '../knowledge/ResourceViews'
import { T } from '../shell/primitives'
import { Group, GroupRow } from '../ui/Grouped'

const nameOf = (item: AutomationSummary) => item.name || item.title || 'Automation'

/** One that starts on an email instead of a time, as the list shows it. */
export type EmailRow = { id: string; name: string; enabled: boolean; detail: string }

export function AutomationList({ items, emails = [], onOpen, onNew }: {
  items: AutomationSummary[]
  emails?: EmailRow[]
  onOpen: (id: string) => void
  onNew: () => void
}) {
  const groups = [
    { label: 'On', emails: emails.filter((row) => row.enabled), items: items.filter((item) => item.enabled !== false) },
    { label: 'Paused', emails: emails.filter((row) => !row.enabled), items: items.filter((item) => item.enabled === false) },
  ]
  return (
    <>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon="plus" accessibilityLabel="New automation" onPress={onNew} />
      </Stack.Toolbar>
      {items.length || emails.length ? (
        <View style={{ gap: 22 }}>
          {groups.map((group) => group.items.length || group.emails.length ? (
            <Group key={group.label} label={group.label}>
              {group.emails.map((row) => <GroupRow key={row.id} symbol="envelope" title={row.name} detail={row.detail} onPress={() => onOpen(row.id)} />)}
              {group.items.map((item) => (
                <GroupRow key={item._id} symbol="clock" title={nameOf(item)} detail={formatSchedule(item.schedule, item.timezone)} onPress={() => onOpen(item._id)} />
              ))}
            </Group>
          ) : null)}
        </View>
      ) : (
        <CreatureEmpty
          title="No automations yet"
          detail="Schedule work for Overlay to do on its own, like a daily digest. Tap + to create one."
          shape="clover"
          color="#0d9488"
          action="New automation"
          onAction={onNew}
        />
      )}
    </>
  )
}

export function runLabel(run: AutomationRunSummary): string {
  if (run.status === 'completed' || run.status === 'succeeded') return 'Finished'
  if (run.status === 'cancelled') return 'Cancelled'
  if (run.status === 'skipped') return 'Skipped'
  return formatAutomationRunError(run.errorMessage ?? run.error) || 'Did not finish'
}

/** What an automation does, when it runs, who does it, and how its runs went. Edit and Delete are in the screen's "…" menu. */
export function AutomationDetail({ theme, item, runs, step, agent, model, onRun, onToggle, onOpenRun, onAgent, onModel, onArchive, busy = false }: {
  theme: Theme
  item: AutomationSummary
  runs: AutomationRunSummary[]
  step?: string
  /** Who does it. */
  agent?: { name: string; picture: React.ReactNode }
  model?: string
  onRun: () => void
  onToggle: () => void
  onOpenRun: (run: AutomationRunSummary) => void
  onAgent?: () => void
  onModel?: () => void
  onArchive?: () => void
  busy?: boolean
}) {
  const active = runs.find((run) => !RUN_TERMINAL.has(run.status))
  const history = runs.filter((run) => RUN_TERMINAL.has(run.status))
  const on = item.enabled !== false
  const instructions = (item.instructions || item.instructionsMarkdown || '').trim()
  return (
    <View style={{ gap: 22 }}>
      <Group>
        <GroupRow symbol="clock" title={formatSchedule(item.schedule, item.timezone)} detail={on && item.nextRunAt ? `Next: ${formatRunTime(item.nextRunAt)}` : undefined} />
        <GroupRow symbol="power" title="On" on={on} disabled={busy} onToggle={onToggle} />
      </Group>
      {instructions ? (
        <Group label="What it does">
          <T selectable style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 24, paddingHorizontal: 16, paddingVertical: 14 }}>{instructions}</T>
        </Group>
      ) : null}
      <Group>
        {active ? (
          <GroupRow
            picture={<ActivityIndicator size="small" color={theme.muted as string} />}
            title={active.waitingForOwner ? 'Waiting for you' : 'Running now'}
            detail={step ? readableStep(step) : undefined}
            onPress={() => onOpenRun(active)}
          />
        ) : <GroupRow symbol="play" title="Run now" chevron={false} disabled={busy} onPress={onRun} />}
      </Group>
      <Group label="Who does it">
        <GroupRow symbol="person.crop.circle" picture={agent?.picture} title="Agent" value={agent?.name ?? 'Overlay'} onPress={onAgent} />
        {/* An agent works on its own model; only a plain automation has one to choose. */}
        <GroupRow symbol="cpu" title="Model" value={model} onPress={onModel} />
      </Group>
      <Group label="Past runs" inset={16}>
        {history.length ? history.map((run) => (
          <GroupRow key={run._id} title={formatRunTime(run.startedAt ?? run.scheduledFor ?? run.createdAt)} detail={runLabel(run)} onPress={() => onOpenRun(run)} />
        )) : <T style={{ color: theme.muted, fontSize: 16, lineHeight: 22, paddingHorizontal: 16, paddingVertical: 15 }}>{active ? 'The first run is under way.' : 'It hasn’t run yet.'}</T>}
      </Group>
      {onArchive ? <Group hint="It stops running. You can bring it back from Archived."><GroupRow symbol="archivebox" title="Archive" chevron={false} disabled={busy} onPress={onArchive} /></Group> : null}
    </View>
  )
}
