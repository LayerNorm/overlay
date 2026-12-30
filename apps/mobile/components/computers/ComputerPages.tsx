import React, { useState } from 'react'
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, View } from 'react-native'
import { Image } from 'expo-image'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { localPathName } from '../../../../src/shared/agents/local-paths'
import { MAC_WORK_FOLDER } from '../../../../src/shared/agents/thread-work'
import { grantRoots } from '../../../../src/shared/agents/your-computers'
import { useAuth } from '../../contexts/AuthContext'
import { useMode } from '../../contexts/ModeContext'
import { useAgentDirectory, type DirectoryAgent } from '../../hooks/useAgentDirectory'
import { useAgentEyes } from '../../hooks/useAgentEyes'
import { useCloudComputers, useYourComputers, type OwnComputer, type OwnComputerRow } from '../../hooks/useComputers'
import { useNow } from '../../hooks/useNow'
import { useTheme } from '../../hooks/useTheme'
import { cloudComputerName, cloudComputerState, lastUsedLabel } from '../../lib/cloudComputer'
import { errorText } from '../../lib/errorText'
import { computerStateLabel } from '../../lib/threadPlace'
import { AUTH_BASE_URL } from '../../services/appConfig'
import { api, mutateConvex } from '../../services/convexClient'
import { mobileOverlayAppClient } from '../../services/overlayClient'
import { AgentComputerScreen } from '../agents/AgentComputerPreview'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { AgentAvatar } from '../shell/AgentAvatar'
import { OverlayMark } from '../shell/Brand'
import { T } from '../shell/primitives'
import { Group, GroupRow } from '../ui/Grouped'

/** Settings › Computers: the person's own computers, and the ones in the cloud (internal/develop/local-computer.md). */

function Page({ title, children }: { title?: string; children: React.ReactNode }) {
  const { theme } = useTheme()
  return (
    <>
      {title === undefined ? null : <Stack.Screen options={{ title }} />}
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 60, gap: 22 }}>{children}</ScrollView>
    </>
  )
}

function Loading() {
  const { theme } = useTheme()
  return <ActivityIndicator style={{ paddingTop: 40 }} color={theme.muted as string} />
}

function Gone({ title, detail }: { title: string; detail: string }) {
  const router = useRouter()
  return <Page title=""><CreatureEmpty title={title} detail={detail} shape="cloud" color="#94a3b8" action="Back to Computers" onAction={() => router.back()} /></Page>
}

function Hero({ symbol, title, detail }: { symbol: string; title: string; detail: string }) {
  const { theme } = useTheme()
  return (
    <View style={{ alignItems: 'center', paddingTop: 14, paddingBottom: 4 }}>
      <View style={{ width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}>
        <Image alt="" source={`sf:${symbol}`} style={{ width: 50, height: 42 }} contentFit="contain" tintColor={theme.foreground as string} />
      </View>
      <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 23, lineHeight: 29, letterSpacing: -0.4, fontFamily: 'GeistSemibold', textAlign: 'center', paddingTop: 14 }}>{title}</T>
      <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21, textAlign: 'center', paddingTop: 2, maxWidth: 290 }}>{detail}</T>
    </View>
  )
}

function useAgentsById(workspaceId: string | null): ReadonlyMap<string, DirectoryAgent> {
  const { agents } = useAgentDirectory(workspaceId)
  return new Map((agents ?? []).map((agent) => [agent.id, agent]))
}

export function ComputersPage() {
  const { theme, isDark } = useTheme()
  const { user } = useAuth()
  const { mode } = useMode()
  const router = useRouter()
  const own = useYourComputers()
  const cloud = useCloudComputers()
  const agents = useAgentsById(own.workspaceId)
  const [creating, setCreating] = useState(false)
  const error = own.error ?? cloud.error
  if (error) {
    return <Page><CreatureEmpty title="Could not load your computers" detail="Check your connection and try again." shape="cloud" color="#94a3b8" action="Try again" onAction={() => { own.retry(); cloud.retry() }} /></Page>
  }
  if (!own.computers || cloud.loading) return <Page><Loading /></Page>
  const mine = (cloud.computers ?? []).some((computer) => computer.ownerType === 'user' && computer.ownerId === user?.id)
  const create = async () => {
    if (!own.workspaceId || !user || creating) return
    setCreating(true)
    try {
      await mobileOverlayAppClient.computers.provision(own.workspaceId, { ownerType: 'user', ownerId: user.id })
    } catch (reason) {
      Alert.alert('Could not create the computer', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setCreating(false)
    }
  }
  return (
    <Page>
      <Group label="Your computers" hint="Agents ask before they first use one of your computers.">
        {own.computers.map((group) => (
          <GroupRow key={group.id} symbol="laptopcomputer" title={group.computer.name} detail={stateOf(group, own.now)}
            onPress={() => router.push({ pathname: '/computers/[id]', params: { id: group.id } })} />
        ))}
        <GroupRow symbol="plus" title="Connect a computer" chevron={false} onPress={() => router.push('/computers/connect')} />
      </Group>
      {own.browsers?.length ? (
        <Group label="Browsers without a computer">
          {own.browsers.map((browser) => (
            <GroupRow key={browser.id} symbol="globe" title={browser.name} detail={rowState(browser, own.now)}
              onPress={() => router.push({ pathname: '/computers/[id]', params: { id: browser.id } })} />
          ))}
        </Group>
      ) : null}
      <Group label="Cloud computers" hint={mode === 'personal' ? 'They turn themselves off when they aren’t used.' : 'Each agent has its own. It turns itself off when it isn’t used.'}>
        {(cloud.computers ?? []).map((computer) => {
          const agent = computer.ownerType === 'agent' ? agents.get(computer.ownerId) : undefined
          return (
            <GroupRow key={computer.id} symbol="cloud" title={cloudComputerName(computer, agent?.name ?? null)}
              picture={agent ? <View style={{ width: 20, alignItems: 'center' }}><AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={28} /></View> : undefined}
              detail={cloudComputerState(computer, agent?.name ?? null, user?.id, own.now)}
              onPress={() => router.push({ pathname: '/computers/cloud', params: { id: computer.id } })} />
          )
        })}
        {mine ? null : <GroupRow symbol="plus" title={creating ? 'Starting your computer…' : 'New computer'} chevron={false} disabled={creating} onPress={() => void create()} />}
      </Group>
    </Page>
  )
}

const isOn = (rows: readonly OwnComputerRow[]) => rows.every((row) => row.pausedAt === undefined)
const rowState = (row: OwnComputerRow, now: number) => computerStateLabel({ online: row.status === 'online', off: row.pausedAt !== undefined, lastSeenAt: row.lastSeenAt }, now)
const stateOf = (group: OwnComputer, now: number) => computerStateLabel({ online: group.computer.status === 'online', off: !isOn(group.rows), lastSeenAt: group.computer.lastSeenAt }, now)

/** Changes that show at once and go back if they could not be saved. */
function useChange() {
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const change = async (key: string, on: boolean, run: () => Promise<unknown>) => {
    setPending((current) => ({ ...current, [key]: on }))
    try {
      await run()
    } catch (reason) {
      Alert.alert('Not changed', errorText(reason, 'Check your connection and try again.'))
    } finally {
      setPending(({ [key]: _done, ...rest }) => rest)
    }
  }
  return { change, shown: (key: string, saved: boolean) => pending[key] ?? saved }
}

/** One of the person's computers, or a browser on a computer without the Overlay app. */
export function OwnComputerPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const own = useYourComputers()
  if (!own.computers) return <Page title=""><Loading /></Page>
  const group = own.computers.find((item) => item.id === id || item.rows.some((row) => row.id === id))
  const browser = own.browsers?.find((item) => item.id === id)
  if (!own.workspaceId || (!group && !browser)) return <Gone title="Computer removed" detail="It isn’t connected to your account anymore." />
  return group ? <ComputerDetails workspaceId={own.workspaceId} group={group} now={own.now} /> : <BrowserDetails workspaceId={own.workspaceId} browser={browser!} now={own.now} />
}

const pause = (workspaceId: string, rows: readonly OwnComputerRow[], on: boolean) => Promise.all(
  rows.map((row) => mutateConvex(api.agents.computers.setPaused, { workspaceId, environmentId: row.id, paused: !on })))

function useRemove(workspaceId: string) {
  const router = useRouter()
  return (title: string, detail: string, rows: readonly OwnComputerRow[]) => Alert.alert(title, detail, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Remove', style: 'destructive', onPress: () => void mutateConvex(api.agents.computers.remove, { workspaceId, environmentIds: rows.map((row) => row.id) })
        .then(() => router.back())
        .catch((reason: unknown) => Alert.alert('Not removed', errorText(reason, 'Check your connection and try again.'))),
    },
  ])
}

function ComputerDetails({ workspaceId, group, now }: { workspaceId: string; group: OwnComputer; now: number }) {
  const { theme, isDark } = useTheme()
  const { computer, rows, browsers } = group
  const { agents } = useAgentDirectory(workspaceId)
  const { change, shown } = useChange()
  const remove = useRemove(workspaceId)
  const on = shown('on', isOn(rows))
  const folders = computer.filesystemGrant && (computer.filesystemGrant as { mode?: string }).mode === 'all_user_files' ? null
    : [...new Set(rows.flatMap((row) => grantRoots(row.filesystemGrant)))].filter((path) => localPathName(path) !== MAC_WORK_FOLDER)
  const allowed = new Set(rows.flatMap((row) => row.automationAgentIds ?? []))
  const allow = (agentId: string, next: boolean) => change(`agent:${agentId}`, next, () => {
    const agentIds = new Set(allowed)
    if (next) agentIds.add(agentId)
    else agentIds.delete(agentId)
    return Promise.all(rows.map((row) => mutateConvex(api.agents.computers.setAutomationAgents, { workspaceId, environmentId: row.id, agentIds: [...agentIds] })))
  })
  return (
    <Page title="">
      <Hero symbol="laptopcomputer" title={computer.name} detail={stateOf(group, now)} />
      <Group inset={16} hint="Agents ask you the first time they need it.">
        <GroupRow title="Agents can use it" on={on} onToggle={(next) => void change('on', next, () => pause(workspaceId, rows, next))} />
        {browsers.map((browser) => (
          <GroupRow key={browser.id} title="They can use its Chrome too" disabled={!on} on={on && shown(browser.id, browser.pausedAt === undefined)}
            onToggle={(next) => void change(browser.id, next, () => pause(workspaceId, [browser], next))} />
        ))}
      </Group>
      <Group label="Folders agents can open" hint="Add or remove folders in the Overlay app on that computer.">
        {folders === null ? <GroupRow symbol="folder" title="All your files" />
          : folders.length ? folders.map((path) => <GroupRow key={path} symbol="folder" title={localPathName(path)} detail={path} />)
            : <GroupRow symbol="folder" title="None yet" />}
      </Group>
      {agents?.length ? (
        <Group label="Can use it in automations" hint="An automation can run while you’re away, so choose who may.">
          {agents.map((agent) => (
            <GroupRow key={agent.id} title={agent.name} disabled={!on} picture={<AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={28} />}
              on={shown(`agent:${agent.id}`, allowed.has(agent.id))} onToggle={(next) => void allow(agent.id, next)} />
          ))}
        </Group>
      ) : null}
      <Group inset={16}>
        <GroupRow title="Remove this computer" destructive onPress={() => remove(`Remove ${computer.name}?`,
          `Agents lose access to it${browsers.length ? ' and to Chrome on it' : ''}. Threads and files on the computer stay there. To add it back, open Overlay on it.`, [...rows, ...browsers])} />
      </Group>
    </Page>
  )
}

function BrowserDetails({ workspaceId, browser, now }: { workspaceId: string; browser: OwnComputerRow; now: number }) {
  const { change, shown } = useChange()
  const remove = useRemove(workspaceId)
  return (
    <Page title="">
      <Hero symbol="globe" title={browser.name} detail={rowState(browser, now)} />
      <Group inset={16} hint="This browser is connected without the Overlay app on that computer.">
        <GroupRow title="Agents can use it" on={shown('on', browser.pausedAt === undefined)} onToggle={(next) => void change('on', next, () => pause(workspaceId, [browser], next))} />
      </Group>
      <Group inset={16}>
        <GroupRow title="Remove this browser" destructive onPress={() => remove(`Remove ${browser.name}?`, 'Agents lose access to this browser. To add it back, open the Overlay extension in it.', [browser])} />
      </Group>
    </Page>
  )
}

const DOWNLOAD_PAGE = `${AUTH_BASE_URL}/download`
const STEPS = [
  { title: 'Get the Overlay app on that computer' },
  { title: 'Sign in with this account' },
  { title: 'Choose the folders agents may open', detail: 'Only those folders. You can change this any time.' },
]

/** How to connect a computer, which moves on by itself once one appears. */
export function ConnectComputerPage() {
  const { theme } = useTheme()
  const { user } = useAuth()
  const router = useRouter()
  const eyes = useAgentEyes(true)
  const own = useYourComputers()
  const [before, setBefore] = useState<ReadonlySet<string> | null>(null)
  if (own.computers && !before) setBefore(new Set(own.computers.flatMap((group) => group.rows.map((row) => row.id))))
  const found = before ? own.computers?.find((group) => group.rows.every((row) => !before.has(row.id))) : undefined
  const mail = () => void Linking.openURL(`mailto:${encodeURIComponent(user?.email ?? '')}?subject=${encodeURIComponent('Get Overlay on your computer')}&body=${encodeURIComponent(`Open this on the computer you want to connect:\n${DOWNLOAD_PAGE}`)}`)
    .catch(() => Alert.alert('No email app', `On that computer, open ${DOWNLOAD_PAGE.replace(/^https?:\/\//, '')}`))
  if (found) {
    return (
      <Page>
        <Hero symbol="checkmark" title={`${found.computer.name} is connected`} detail="Agents ask you the first time they need it." />
        <PillButton label="Choose what agents can do" onPress={() => router.replace({ pathname: '/computers/[id]', params: { id: found.id } })} />
      </Page>
    )
  }
  return (
    <Page>
      <Hero symbol="laptopcomputer" title="Work on your own computer" detail="From your phone, while it sits at home or at work." />
      <View style={{ borderRadius: 20, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle, paddingVertical: 8 }}>
        {STEPS.map((step, index) => (
          <View key={step.title} style={{ flexDirection: 'row', gap: 14, paddingHorizontal: 16, paddingVertical: 11 }}>
            <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.border }}>
              <T style={{ color: theme.foreground, fontSize: 14, fontFamily: 'GeistMedium' }}>{index + 1}</T>
            </View>
            <View style={{ flex: 1 }}>
              <T style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 25 }}>{step.title}</T>
              {step.detail ? <T style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{step.detail}</T> : null}
            </View>
          </View>
        ))}
      </View>
      <PillButton label="Email me the download link" onPress={mail} />
      <View accessible style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        <OverlayMark size={26} color={theme.foreground} eyeX={eyes.x} eyeY={eyes.y} />
        <T style={{ color: theme.muted, fontSize: 15 }}>Waiting for your computer</T>
      </View>
    </Page>
  )
}

/** One cloud computer: open its screen, turn it on or off, or delete it. */
export function CloudComputerPage() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { theme, isDark } = useTheme()
  const { user } = useAuth()
  const router = useRouter()
  const now = useNow()
  const cloud = useCloudComputers()
  const agents = useAgentsById(cloud.workspaceId)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<'start' | 'stop' | 'delete' | null>(null)
  if (cloud.loading) return <Page title=""><Loading /></Page>
  const computer = cloud.computers?.find((item) => item.id === id)
  const workspaceId = cloud.workspaceId
  if (!computer || !workspaceId) return <Gone title="Computer deleted" detail="It isn’t in this workspace anymore." />
  const agent = computer.ownerType === 'agent' ? agents.get(computer.ownerId) : undefined
  const name = cloudComputerName(computer, agent?.name ?? null)
  const on = computer.status === 'ready'
  const run = async (action: 'start' | 'stop' | 'delete', failed: string, work: () => Promise<unknown>) => {
    if (busy) return
    setBusy(action)
    try {
      await work()
    } catch (reason) {
      Alert.alert(failed, errorText(reason, 'Check your connection and try again.'))
    } finally {
      setBusy(null)
    }
  }
  const stop = () => Alert.alert('Stop this computer?', agent ? `${agent.name} can’t use it until it’s started again. Its files stay.` : 'Its files stay. You can start it again later.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Stop', style: 'destructive', onPress: () => void run('stop', 'Could not stop it', () => mobileOverlayAppClient.computers.stop(workspaceId, computer.id)) },
  ])
  const remove = () => Alert.alert('Delete this computer?', 'Everything saved only on it is lost. You can’t undo this.', [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Delete', style: 'destructive', onPress: () => void run('delete', 'Could not delete it', async () => {
        const response = await mobileOverlayAppClient.computers.destroy(workspaceId, computer.id)
        if (!response.ok) throw new Error('')
        router.back()
      }),
    },
  ])
  return (
    <Page title="">
      <View style={{ alignItems: 'center', paddingTop: 8 }}>
        <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 23, lineHeight: 29, letterSpacing: -0.4, fontFamily: 'GeistSemibold', textAlign: 'center' }}>{name}</T>
        <T style={{ color: theme.muted, fontSize: 15, lineHeight: 21 }}>{cloudComputerState(computer, agent?.name ?? null, user?.id, now)}</T>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Open the screen" disabled={!on} onPress={() => setOpen(true)}
        style={({ pressed }) => ({ aspectRatio: 16 / 10, borderRadius: 22, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: theme.surfaceSubtle, opacity: pressed ? 0.8 : 1 })}>
        {agent ? <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={64} />
          : <Image alt="" source="sf:desktopcomputer" style={{ width: 52, height: 46 }} contentFit="contain" tintColor={theme.muted as string} />}
        <T style={{ color: theme.muted, fontSize: 15 }}>{on ? 'Tap to see the screen' : computer.status === 'provisioning' ? 'Getting ready' : 'The screen is off'}</T>
      </Pressable>
      <View style={{ gap: 10 }}>
        {on ? (
          <>
            <PillButton label="Open" disabled={busy !== null} onPress={() => setOpen(true)} />
            <PillButton label="Stop" variant="secondary" busy={busy === 'stop'} disabled={busy !== null || Boolean(computer.controlledByUserId)} onPress={stop} />
          </>
        ) : computer.status === 'provisioning' ? null : (
          <PillButton label="Start" busy={busy === 'start'} disabled={busy !== null} onPress={() => void run('start', 'Could not start it', () => mobileOverlayAppClient.computers.start(workspaceId, computer.id))} />
        )}
      </View>
      <Group>
        <GroupRow symbol="person" title="Used by" value={agent?.name ?? (computer.ownerId === user?.id ? 'You' : 'Someone else')} />
        <GroupRow symbol="clock" title="Last used" value={lastUsedLabel(computer.lastActiveAt, now)} />
      </Group>
      <Group inset={16}><GroupRow title={busy === 'delete' ? 'Deleting…' : 'Delete this computer'} destructive disabled={busy !== null} onPress={remove} /></Group>
      {open ? <AgentComputerScreen computer={computer} agent={agent} onClose={() => setOpen(false)} /> : null}
    </Page>
  )
}
