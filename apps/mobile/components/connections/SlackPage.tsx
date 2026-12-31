import React, { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Linking, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { SLACK_WHO_CAN_ASK, slackPersonAccess } from '../../../../src/shared/integrations/slack-connect'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { errorText } from '../../lib/errorText'
import { hapticNotify } from '../../lib/haptics'
import { ConnectError, connectSlack } from '../../services/connectedAppsService'
import { api, mutateConvex } from '../../services/convexClient'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { MemberAvatar } from '../identity/IdentityAvatar'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow } from '../ui/Grouped'
import { Hero, PageLoading, SettingsPage, confirmRemoval, useChange } from '../ui/SettingsPage'
import { AppMark, useConnectionScope } from './ConnectionsPage'

type Settings = { whoCanAsk: 'linked' | 'everyone' | 'specific'; slackConnect: boolean }

/** Settings › Connections › Slack, as on the web (internal/develop/slack-integration.md). */
export function SlackPage() {
  const workspaceId = useConnectionScope()
  const status = useLiveResource(api.integrations.slack.status, workspaceId ? { workspaceId } : null)
  const { change, shown } = useChange()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<'who' | 'account' | null>(null)
  const [linking, setLinking] = useState<'code' | 'wrong_account' | null>(null)
  if (status.error) return <SettingsPage fill><CreatureEmpty title="Could not load Slack" detail="Check your connection and try again." shape="cloud" color="#94a3b8" action="Try again" onAction={status.retry} /></SettingsPage>
  if (!workspaceId || status.data === undefined) return <SettingsPage><PageLoading /></SettingsPage>
  if (status.data === null) return <SettingsPage fill><CreatureEmpty title="Slack isn’t available here" detail="It works in team workspaces." shape="cloud" color="#94a3b8" /></SettingsPage>
  const { installation, link, settings, people, canManage } = status.data

  const start = (step: 'install' | 'link') => {
    if (busy) return
    setBusy(true)
    connectSlack(step, workspaceId)
      .then((done) => { if (done) hapticNotify() })
      .catch((reason: unknown) => {
        if (reason instanceof ConnectError && reason.code === 'different_account') setLinking('wrong_account')
        else Alert.alert(step === 'install' ? 'Slack wasn’t added' : 'Not linked', errorText(reason, 'Try again in a moment.'))
      })
      .finally(() => setBusy(false))
  }
  if (!installation) {
    return (
      <SettingsPage>
        <Hero picture={<AppMark app="slack" size={36} />} title="Not connected" detail={canManage ? 'Ask Overlay from any Slack channel.' : 'Ask an owner or admin of this workspace to add Overlay to Slack.'} />
        {canManage ? <PillButton label="Add to Slack" busy={busy} onPress={() => start('install')} /> : null}
      </SettingsPage>
    )
  }
  const save = (next: Partial<Settings>) => mutateConvex(api.integrations.slack.updateSettings, { workspaceId, ...settings, ...next })
  const rule = settings.whoCanAsk
  return (
    <SettingsPage>
      <Group>
        <GroupRow picture={<AppMark app="slack" />} title={installation.teamName} detail={installation.installedByName ? `Connected by ${installation.installedByName}` : 'Connected'} />
        <GroupRow symbol="person" title="Your account" detail={link ? `Linked as ${link.slackUserName ?? link.slackUserId}` : 'Link it to ask Overlay in Slack'} disabled={busy} onPress={() => setOpen('account')} />
      </Group>
      <Group label="Who can ask" inset={16} hint={canManage ? 'People at other companies can read answers in channels you share with them.' : 'Only owners and admins can change these.'}>
        <GroupRow title="Who can ask Overlay" detail={SLACK_WHO_CAN_ASK.find((choice) => choice.value === rule)?.label} disabled={!canManage} onPress={() => setOpen('who')} />
        <GroupRow title="Answer in channels shared with other companies" disabled={!canManage} on={shown('connect', settings.slackConnect)} onToggle={(slackConnect) => void change('connect', slackConnect, () => save({ slackConnect }))} />
        <GroupRow title="Before it sends or changes something" value="Asks first" />
      </Group>
      {canManage && rule !== 'linked' ? (
        <Group label="Linked members" hint={people.length ? undefined : 'People appear here once they link their Slack account.'}>
          {people.length ? people.map((person) => {
            const { canAsk, next } = slackPersonAccess(rule, person.access)
            return (
              <GroupRow key={person.userId} picture={<MemberAvatar name={person.name} size={28} />} title={person.name} detail={person.slackUserName ?? undefined}
                on={shown(person.userId, canAsk)} onToggle={(on) => void change(person.userId, on, () => mutateConvex(api.integrations.slack.setPersonAccess, { workspaceId, userId: person.userId, access: next }))} />
            )
          }) : <GroupRow symbol="person.2" title="No linked members yet" />}
        </Group>
      ) : null}
      {canManage ? (
        <Group inset={16}>
          <GroupRow title="Disconnect Slack" destructive onPress={() => confirmRemoval({
            title: 'Disconnect Slack?', detail: `Overlay stops answering in ${installation.teamName}. Threads that started in Slack stay in Overlay.`, action: 'Disconnect',
            failed: 'Could not disconnect', run: () => mutateConvex(api.integrations.slack.disconnect, { workspaceId }),
          })} />
        </Group>
      ) : null}
      <ChoiceSheet visible={open === 'who'} title="Who can ask Overlay" onClose={() => setOpen(null)}>
        <Group inset={16}>
          {SLACK_WHO_CAN_ASK.map((choice) => (
            <GroupRow key={choice.value} title={choice.label} chosen={choice.value === rule} onPress={() => {
              setOpen(null)
              if (choice.value !== rule) void save({ whoCanAsk: choice.value }).catch((reason: unknown) => Alert.alert('Not changed', errorText(reason, 'Try again in a moment.')))
            }} />
          ))}
        </Group>
      </ChoiceSheet>
      <ChoiceSheet visible={open === 'account'} title="Your Slack account" hint={link ? `Linked as ${link.slackUserName ?? link.slackUserId}` : undefined} onClose={() => setOpen(null)}>
        <Group>
          <GroupRow symbol="message" title={link ? 'Use another account' : 'Link with a message'} detail="Send Overlay a code in the Slack app" onPress={() => { setOpen(null); setLinking('code') }} />
          {link ? null : <GroupRow symbol="safari" title="Sign in to Slack" onPress={() => { setOpen(null); start('link') }} />}
        </Group>
        {link ? (
          <Group inset={16}>
            <GroupRow title="Unlink" destructive onPress={() => {
              setOpen(null)
              void mutateConvex(api.integrations.slack.unlink, { workspaceId }).catch((reason: unknown) => Alert.alert('Not unlinked', errorText(reason, 'Try again in a moment.')))
            }} />
          </Group>
        ) : null}
      </ChoiceSheet>
      {linking ? <SlackCode workspaceId={workspaceId} wrongAccount={linking === 'wrong_account'} linkedAt={link?.linkedAt ?? null} onClose={() => setLinking(null)} /> : null}
    </SettingsPage>
  )
}

/** Links whichever Slack account sends the code to Overlay, and closes once it has. */
function SlackCode({ workspaceId, wrongAccount, linkedAt, onClose }: { workspaceId: string; wrongAccount: boolean; linkedAt: number | null; onClose: () => void }) {
  const { theme } = useTheme()
  const [code, setCode] = useState<{ code: string; expiresAt: number } | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'expired' | 'failed'>('loading')
  const [copied, setCopied] = useState(false)
  const [before] = useState(linkedAt)
  const load = useCallback(() => {
    void mutateConvex(api.integrations.slack.createLinkCode, { workspaceId })
      .then((next) => { setCode(next); setState('ready') })
      .catch(() => setState('failed'))
  }, [workspaceId])
  useEffect(load, [load])
  useEffect(() => {
    if (!code) return
    const timer = setTimeout(() => setState('expired'), Math.max(0, code.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [code])
  const linked = linkedAt !== null && linkedAt !== before
  useEffect(() => {
    if (!linked) return
    hapticNotify()
    onClose()
  }, [linked, onClose])
  const message = code ? `link ${code.code}` : ''
  return (
    <ChoiceSheet
      visible
      title={wrongAccount ? 'Slack is signed in to another account' : 'Link with a message'}
      hint="Send this to Overlay as a direct message, from the Slack account you want to use."
      onClose={onClose}
    >
      <View accessibilityLiveRegion="polite" style={{ minHeight: 64, borderRadius: 20, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, backgroundColor: theme.surfaceSubtle }}>
        {state === 'loading' ? <ActivityIndicator color={theme.muted as string} />
          : <T selectable={state === 'ready'} style={{ color: state === 'ready' ? theme.foreground : theme.muted, fontSize: state === 'ready' ? 20 : 16, fontFamily: 'GeistMedium' }}>{state === 'ready' ? message : state === 'expired' ? 'This code expired.' : 'Could not get a code.'}</T>}
      </View>
      {state === 'expired' || state === 'failed'
        ? <PillButton label={state === 'expired' ? 'New code' : 'Try again'} onPress={() => { setState('loading'); load() }} />
        : <PillButton label={copied ? 'Open Slack' : 'Copy'} disabled={state !== 'ready'} onPress={() => {
          if (copied) void Linking.openURL('slack://open').catch(() => Alert.alert('Slack isn’t on this iPhone', 'Send the message from Slack on your computer.'))
          else void Clipboard.setStringAsync(message).then(() => setCopied(true))
        }} />}
      <T style={{ color: theme.muted, fontSize: 14, lineHeight: 20, paddingHorizontal: 12 }}>It works once, for 10 minutes. Don’t share it: whoever sends it can use Overlay as you.</T>
    </ChoiceSheet>
  )
}
