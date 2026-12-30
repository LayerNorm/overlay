import React, { useState } from 'react'
import { ActionSheetIOS, Alert, Pressable, View } from 'react-native'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { api } from '../../services/convexClient'
import { setMemberSpendCap } from '../../services/workspaceManagementService'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { NativeSegmented } from '../navigation/NativeSegmented'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'
import { Hint } from '../ui/Grouped'
import { PageLoading, SettingsPage } from '../ui/SettingsPage'
import { ShareBar } from './ShareBar'

type Kind = 'people' | 'agents' | 'models' | 'automations'
type Line = { key: string; name: string; cents: number; detail?: string; picture?: React.ReactNode; onPress?: () => void }

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`
const share = (percent: number) => percent > 0 && percent < 1 ? 'Under 1%' : `${Math.round(percent)}%`

/** Dollars typed as "$1,250.50", in cents; null when it isn't $0 or more. */
export function parseDollars(value: string | undefined): number | null {
  const text = (value ?? '').replace(/[$,\s]/g, '')
  const amount = Number(text)
  return text && Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null
}

/** Workspace › Usage: how much of the plan is used, and by whom. Members see models only; owners and admins see all of it. */
export function UsagePage() {
  const { theme, isDark } = useTheme()
  const ready = useNativeDataReady()
  const { activeWorkspaceId: id } = useWorkspace()
  const args = ready && id ? { workspaceId: id } : null
  const billing = useLiveResource(api.billing.browse.workspaceSummary, args)
  const people = useLiveResource(api.billing.memberSpend.members, args).data
  const sources = useLiveResource(api.billing.usageSources.list, args).data
  const [chosen, setKind] = useState<Kind>('people')
  const summary = billing.data
  if (billing.error) return <SettingsPage title="Usage" fill><CreatureEmpty title="Could not load the usage" detail="Check your connection and try again." shape="cloud" color="#94a3b8" action="Try again" onAction={billing.retry} /></SettingsPage>
  if (!id || summary === undefined) return <SettingsPage title="Usage"><PageLoading /></SettingsPage>
  const usage = summary?.usage
  if (!summary || !usage) return <SettingsPage title="Usage" fill><CreatureEmpty title="Nothing used yet" detail="Usage shows up here once the workspace has a plan." shape="cloud" color="#94a3b8" /></SettingsPage>

  const manager = summary.canManage
  const kind = manager ? chosen : 'models'
  const setCap = (person: { userId: string; name: string; capCents: number | null }) => {
    const save = (cents: number | null) => void setMemberSpendCap(id, person.userId, cents).catch((reason: unknown) => Alert.alert('Not saved', errorText(reason, 'Check your connection and try again.')))
    const ask = () => Alert.prompt(`Limit for ${person.name}`, 'Dollars each billing period. Everything they start counts, their automations and agents too.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Save', onPress: (value?: string) => {
        const cents = parseDollars(value)
        if (cents === null) Alert.alert('Enter an amount of $0 or more.')
        else save(cents)
      } },
    ], 'plain-text', person.capCents === null ? '' : String(person.capCents / 100), 'decimal-pad')
    if (person.capCents === null) return ask()
    ActionSheetIOS.showActionSheetWithOptions({ title: person.name, options: ['Change the limit', 'Remove the limit', 'Cancel'], destructiveButtonIndex: 1, cancelButtonIndex: 2 }, (index) => {
      if (index === 0) ask()
      if (index === 1) save(null)
    })
  }
  const fromSources = (which: 'agent' | 'automation'): Line[] | undefined => sources?.sources.filter((source) => source.kind === which).map((source) => ({
    key: source.id, name: source.name, cents: source.cents,
    picture: source.kind === 'agent' && source.agent ? <AgentAvatar agent={{ name: source.name, ...source.agent }} dark={isDark} foreground={theme.foreground as string} size={26} /> : undefined,
  }))
  const models = usage.lines.find((line) => line.key === 'models')
  const lines: Record<Kind, Line[] | undefined> = {
    people: people?.people.filter((person) => person.spentCents > 0 || person.capCents !== null || people.people.length <= 20).map((person) => ({
      key: person.userId, name: person.name, cents: person.spentCents,
      detail: person.capCents === null ? undefined : `${dollars(person.capUsedCents)} of ${dollars(person.capCents)} limit`,
      picture: <MemberAvatar name={person.name} size={26} />,
      ...(people.hasBillingAccount ? { onPress: () => setCap(person) } : {}),
    })),
    agents: fromSources('agent'),
    automations: fromSources('automation'),
    models: [
      ...(models?.details ?? []).map((model) => ({ key: `model:${model.label}`, name: model.label, cents: model.cents, detail: model.quantity })),
      ...usage.lines.filter((line) => line !== models).map((line) => ({ key: line.key, name: line.label, cents: line.cents, detail: line.quantity })),
    ],
  }
  const shownLines = lines[kind]
  const total = Math.max(usage.totalCents, (shownLines ?? []).reduce((sum, line) => sum + line.cents, 0))
  // What agents and automations didn't do was done in plain chats, or before they were counted apart.
  const rest = shownLines && (kind === 'agents' || kind === 'automations') ? total - shownLines.reduce((sum, line) => sum + line.cents, 0) : 0
  const hint = usage.truncated || people?.truncated || sources?.truncated ? 'There are more charges than can be counted here, so some totals are low.'
    : kind === 'people' && people?.hasBillingAccount ? 'Tap a person to set a limit.'
    : rest > 0.5 ? `The other ${share(rest / total * 100)} went to other work.` : null
  return (
    <SettingsPage title="Usage">
      <View style={{ paddingHorizontal: 4, gap: 2 }}>
        <T accessibilityRole="header" style={{ color: theme.foreground, fontFamily: 'GeistSemibold', fontSize: 32, lineHeight: 38, letterSpacing: -0.8 }}>{`${share(summary.credits.allowancePercentUsed)} used`}</T>
        {usage.periodEnd ? <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21 }}>{`Starts over on ${new Date(usage.periodEnd).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}`}</T> : null}
      </View>
      {manager ? (
        <NativeSegmented value={kind} onChange={setKind} options={[{ label: 'People', value: 'people' }, { label: 'Agents', value: 'agents' }, { label: 'Models', value: 'models' }, { label: 'Automations', value: 'automations' }]} />
      ) : null}
      {shownLines === undefined ? <PageLoading /> : shownLines.length ? (
        <View>
          <View style={{ borderRadius: 20, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.surfaceSubtle, paddingVertical: 6 }}>
            {shownLines.map((line) => <UsageLine key={line.key} line={line} percent={total > 0 ? line.cents / total * 100 : 0} />)}
          </View>
          {hint ? <Hint>{hint}</Hint> : null}
        </View>
      ) : <Hint>{kind === 'agents' ? 'No agent has used anything this period.' : kind === 'automations' ? 'No automation has used anything this period.' : 'Nothing used yet this period.'}</Hint>}
    </SettingsPage>
  )
}

function UsageLine({ line, percent }: { line: Line; percent: number }) {
  const { theme } = useTheme()
  return (
    <Pressable accessible accessibilityRole={line.onPress ? 'button' : 'text'} accessibilityLabel={[line.name, share(percent), dollars(line.cents), line.detail].filter(Boolean).join(', ')} disabled={!line.onPress} onPress={line.onPress}
      style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 10, gap: 8, backgroundColor: pressed ? theme.border : 'transparent' })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {line.picture}
        <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 16.5, lineHeight: 22 }}>{line.name}</T>
        <T style={{ color: theme.foreground, fontSize: 16, lineHeight: 22, fontVariant: ['tabular-nums'] }}>{share(percent)}</T>
      </View>
      <ShareBar percent={percent} />
      <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{[dollars(line.cents), line.detail].filter(Boolean).join(' · ')}</T>
    </Pressable>
  )
}
