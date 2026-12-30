import React, { useState } from 'react'
import { Alert, Linking, View } from 'react-native'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { BYOK_PROVIDER_PRESETS } from '@overlay/llm-gateway/presets'
import { formatByokModelDisplayName, parseDiscoveredModels } from '../../../../src/shared/ai/gateway/byok-model-conversion'
import { SUBSCRIPTION_PROVIDERS, byokPresetLogo } from '../../../../src/shared/ai/gateway/subscription-providers'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useMode } from '../../contexts/ModeContext'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { errorText } from '../../lib/errorText'
import { hapticNotify, hapticSelect } from '../../lib/haptics'
import { api } from '../../services/convexClient'
import {
  addProviderKey, disconnectProvider, providerLabel, refreshProviderConnection, renameProviderConnection, replaceProviderKey, setProviderModel,
  type ProviderConnection, type ProviderScope,
} from '../../services/providersService'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { PillButton } from '../creatures/PillButton'
import { ProviderLogo, providerLogoFromLabel } from '../identity/ProviderLogo'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Field } from '../ui/Field'
import { Group, GroupRow } from '../ui/Grouped'
import { Hero, PageLoading, SettingsPage, confirmRemoval, useChange } from '../ui/SettingsPage'
import { useConnectionScope } from './ConnectionsPage'

function useProviders() {
  const workspaceId = useConnectionScope()
  return useLiveResource(api.providers.browse.connections, workspaceId ? { workspaceId } : null)
}

/** The company behind a connection, its logo, and the account or key name when that says something more. */
function describe(item: ProviderConnection) {
  const subscription = item.authKind === 'subscription'
  const company = subscription ? SUBSCRIPTION_PROVIDERS.find((row) => row.id === item.subscriptionProvider)?.label : providerLabel(item.providerId)
  const title = subscription && company ? company : item.displayName
  return {
    title,
    logo: subscription ? item.subscriptionProvider ?? item.providerId : byokPresetLogo(item.providerId) ?? providerLogoFromLabel(company ?? '') ?? providerLogoFromLabel(item.displayName) ?? item.providerId,
    second: subscription ? (item.displayName === company ? undefined : item.displayName) : company === item.displayName ? undefined : company,
  }
}

/** Its models by name: the ones it offers, plus any still on that it stopped listing. */
function modelsOf(item: ProviderConnection) {
  const names = new Map<string, string | undefined>(parseDiscoveredModels(item.discoveredModelsJson).map((model) => [model.id, model.name]))
  for (const id of item.enabledModelIds) if (!names.has(id)) names.set(id, undefined)
  return [...names].map(([id, name]) => ({ id, name: formatByokModelDisplayName(id, name) })).sort((a, b) => a.name.localeCompare(b.name))
}

/** Settings › Models: the default model, and the subscriptions and keys that add more. */
export function ModelsPage() {
  const router = useRouter()
  const { mode } = useMode()
  const { activeWorkspace } = useWorkspace()
  const { chatModels, uiSettings } = useAppSession()
  const providers = useProviders()
  const [adding, setAdding] = useState(false)
  const open = (section: string, params: Record<string, string> = {}) => router.push({ pathname: '/settings', params: { section, ...params } })
  if (providers.error) return <SettingsPage title="Models" fill><CreatureEmpty title="Could not load your models" detail="Check your connection and try again." shape="cloud" color="#94a3b8" action="Try again" onAction={providers.retry} /></SettingsPage>
  if (providers.data === undefined) return <SettingsPage title="Models"><PageLoading /></SettingsPage>
  const added = (providers.data ?? []).filter((item) => !item.isDefault)
  const mine = added.filter((item) => item.scope !== 'workspace')
  const shared = added.filter((item) => item.scope === 'workspace')
  const row = (item: ProviderConnection) => {
    const { title, logo, second } = describe(item)
    const all = modelsOf(item).length
    const state = item.status === 'error' ? 'Needs attention' : item.status === 'pending' ? 'Not finished' : all ? `${item.enabledModelIds.length} of ${all} models on` : undefined
    return <GroupRow key={item._id} picture={<ProviderLogo provider={logo} label={title} size={22} />} title={title} detail={[second, state].filter(Boolean).join(' · ') || undefined} onPress={() => open('provider', { id: item._id })} />
  }
  return (
    <SettingsPage title="Models">
      <Group>
        <GroupRow symbol="cpu" title="Default model" value={chatModels.find((model) => model.id === uiSettings.defaultAskModelIds[0])?.name ?? 'Automatic'} onPress={() => open('default-model')} />
        <GroupRow symbol="bubble.left.and.text.bubble.right" title="Chat preferences" onPress={() => router.push('/connections/chats')} />
      </Group>
      <Group label={mine.length ? 'Yours' : undefined}>{mine.map(row)}</Group>
      {mode === 'workspace' && shared.length ? <Group label={`${activeWorkspace?.name ?? 'Workspace'}’s`} hint="Everyone in the workspace can use these.">{shared.map(row)}</Group> : null}
      {providers.data === null ? null : <Group><GroupRow symbol="plus" title="Add a subscription or key" chevron={false} onPress={() => setAdding(true)} /></Group>}
      <ChoiceSheet visible={adding} title="Add models" onClose={() => setAdding(false)}>
        <Group>
          <GroupRow symbol="person.crop.circle" title="A subscription you pay for" detail="ChatGPT, Claude and others" onPress={() => { setAdding(false); open('subscription') }} />
          <GroupRow symbol="key" title="An API key" detail="OpenRouter, OpenCode, Groq and others" onPress={() => { setAdding(false); open('add-provider') }} />
        </Group>
      </ChoiceSheet>
    </SettingsPage>
  )
}

/** One subscription or key: whether it works, its name, and which of its models show in lists. */
export function ProviderPage() {
  const router = useRouter()
  const { id } = useLocalSearchParams<{ id?: string }>()
  const { activeWorkspace } = useWorkspace()
  const providers = useProviders()
  const { change, shown } = useChange()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<'name' | 'key' | null>(null)
  const [text, setText] = useState('')
  if (providers.data === undefined && !providers.error) return <SettingsPage title=""><PageLoading /></SettingsPage>
  const item = providers.data?.find((row) => row._id === id)
  if (!item) return <SettingsPage title="" fill><CreatureEmpty title="This connection isn’t here anymore" detail="It may have been disconnected." shape="cloud" color="#94a3b8" /></SettingsPage>
  const { title, logo, second } = describe(item)
  const subscription = item.authKind === 'subscription'
  const manages = item.canManage !== false && !item.isDefault
  const models = modelsOf(item)
  const run = (work: () => Promise<unknown>, failed: string, done?: () => void) => {
    if (busy) return
    setBusy(true)
    work().then(() => { hapticNotify(); done?.() }).catch((reason: unknown) => Alert.alert(failed, errorText(reason, 'Try again in a moment.'))).finally(() => setBusy(false))
  }
  const state = item.status === 'active' ? 'Works' : item.status === 'pending' ? 'Sign-in isn’t finished' : item.status === 'untested' ? 'Not checked yet' : item.lastError ?? 'It stopped working'
  return (
    <SettingsPage title="">
      <Hero picture={<ProviderLogo provider={logo} label={title} size={40} />} title={title} detail={[second, state].filter(Boolean).join(' · ')} />
      {manages ? (
        <Group>
          {subscription && item.status !== 'active' ? <GroupRow symbol="arrow.right.circle" title="Sign in again" onPress={() => router.push({ pathname: '/settings', params: { section: 'subscription', id: item._id, ...(item.subscriptionProvider ? { provider: item.subscriptionProvider } : {}) } })} /> : null}
          <GroupRow symbol="arrow.clockwise" title={busy ? 'Checking…' : 'Check again'} chevron={false} disabled={busy} onPress={() => run(() => refreshProviderConnection(item), 'It didn’t work')} />
          {subscription ? null : <GroupRow symbol="pencil" title="Rename" onPress={() => { setText(item.displayName); setOpen('name') }} />}
          {subscription ? null : <GroupRow symbol="key" title="Replace the key" onPress={() => { setText(''); setOpen('key') }} />}
          {subscription || !item.endpoint ? null : <GroupRow symbol="link" title="Address" value={item.endpoint.replace(/^https:\/\//, '').split('/')[0]} />}
        </Group>
      ) : null}
      {item.scope === 'workspace' ? <Group><GroupRow symbol="person.2" title={`Everyone in ${activeWorkspace?.name ?? 'the workspace'} can use it`} detail={manages ? undefined : 'Only the person who added it can change it.'} /></Group> : null}
      {models.length ? (
        <Group label="Models" inset={16} hint={manages ? 'Only the ones you turn on show in lists.' : undefined}>
          {models.map((model) => {
            const on = item.enabledModelIds.includes(model.id)
            return manages
              ? <GroupRow key={model.id} title={model.name} on={shown(model.id, on)} onToggle={(next) => void change(model.id, next, () => setProviderModel(item, model.id, next))} />
              : on ? <GroupRow key={model.id} title={model.name} /> : null
          })}
        </Group>
      ) : null}
      {manages && item.isDeletable ? (
        <Group inset={16}>
          <GroupRow title="Disconnect" destructive disabled={busy} onPress={() => confirmRemoval({
            title: `Disconnect ${title}?`, detail: 'Its models leave your lists. Chats that use them need another model.', action: 'Disconnect', failed: 'Could not disconnect',
            run: () => disconnectProvider(item).then(() => router.back()),
          })} />
        </Group>
      ) : null}
      <ChoiceSheet visible={open !== null} title={open === 'key' ? 'Replace the key' : 'Rename'} hint={open === 'key' ? 'The saved key is never shown.' : undefined} onClose={() => setOpen(null)}>
        <Field autoFocus placeholder={open === 'key' ? 'New API key' : 'Name'} accessibilityLabel={open === 'key' ? 'New API key' : 'Name'} secureTextEntry={open === 'key'} autoCapitalize={open === 'key' ? 'none' : 'sentences'} autoCorrect={false} maxLength={open === 'key' ? 16_384 : 80} value={text} onChangeText={setText} />
        <PillButton label="Save" busy={busy} disabled={!text.trim()} onPress={() => open === 'key'
          ? run(() => replaceProviderKey(item, text.trim()), 'That key didn’t work', () => { setText(''); setOpen(null) })
          : run(() => renameProviderConnection(item._id, text.trim()), 'Not renamed', () => setOpen(null))} />
      </ChoiceSheet>
    </SettingsPage>
  )
}

const KEY_PROVIDERS = BYOK_PROVIDER_PRESETS.filter((preset) => !preset.isDefault)

/** Adds an API key: which company, the key, and who may use it. */
export function AddProviderPage() {
  const router = useRouter()
  const { mode } = useMode()
  const { activeWorkspace } = useWorkspace()
  const [providerId, setProviderId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [scope, setScope] = useState<ProviderScope>('personal')
  const [busy, setBusy] = useState(false)
  const preset = KEY_PROVIDERS.find((row) => row.id === providerId)
  if (!preset) {
    return (
      <SettingsPage title="Add an API key">
        <Group inset={54}>
          {KEY_PROVIDERS.map((row) => (
            <GroupRow key={row.id} picture={<ProviderLogo provider={byokPresetLogo(row.id) ?? providerLogoFromLabel(row.label) ?? row.id} label={row.label} size={24} />} title={row.allowsCustomEndpoint ? 'Another company' : row.label} detail={row.allowsCustomEndpoint ? 'Any address that works like OpenAI’s' : undefined} onPress={() => setProviderId(row.id)} />
          ))}
        </Group>
      </SettingsPage>
    )
  }
  const ready = (!preset.requiresApiKey || apiKey.trim()) && (!preset.allowsCustomEndpoint || (endpoint.trim().startsWith('https://') && name.trim()))
  const add = (unchecked = false) => {
    if (busy) return
    setBusy(true)
    addProviderKey({
      providerId: preset.id, displayName: name.trim() || preset.label, scope, unchecked,
      endpoint: preset.allowsCustomEndpoint ? endpoint.trim() : preset.defaultBaseURL,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
    })
      .then(() => { hapticNotify(); router.back() })
      .catch((reason: unknown) => Alert.alert('That key didn’t work', errorText(reason, 'Check it and try again.'), unchecked || !preset.allowsCustomEndpoint ? undefined : [
        { text: 'Cancel', style: 'cancel' }, { text: 'Add anyway', onPress: () => add(true) },
      ]))
      .finally(() => setBusy(false))
  }
  return (
    <SettingsPage title={preset.allowsCustomEndpoint ? 'Another company' : preset.label}>
      <Hero picture={<ProviderLogo provider={byokPresetLogo(preset.id) ?? providerLogoFromLabel(preset.label) ?? preset.id} label={preset.label} size={40} />} title={preset.allowsCustomEndpoint ? 'Another company' : preset.label} detail="Overlay keeps the key on its servers, never on this iPhone." />
      <View style={{ gap: 10 }}>
        {preset.allowsCustomEndpoint ? <Field placeholder="https://…/v1" accessibilityLabel="Address" keyboardType="url" autoCapitalize="none" autoCorrect={false} value={endpoint} onChangeText={setEndpoint} /> : null}
        <Field placeholder={preset.requiresApiKey ? 'API key' : 'API key, if it needs one'} accessibilityLabel="API key" secureTextEntry autoCapitalize="none" autoCorrect={false} maxLength={16_384} value={apiKey} onChangeText={setApiKey} />
        <Field placeholder={preset.allowsCustomEndpoint ? 'Name' : `Name (${preset.label})`} accessibilityLabel="Name" maxLength={80} value={name} onChangeText={setName} />
      </View>
      {mode === 'workspace' ? (
        <Group label="Who can use it" inset={16}>
          <GroupRow title="Just me" chosen={scope === 'personal'} onPress={() => { hapticSelect(); setScope('personal') }} />
          <GroupRow title={`Everyone in ${activeWorkspace?.name ?? 'the workspace'}`} chosen={scope === 'workspace'} onPress={() => { hapticSelect(); setScope('workspace') }} />
        </Group>
      ) : null}
      <View style={{ gap: 10 }}>
        <PillButton label="Add" busy={busy} disabled={!ready} onPress={() => add()} />
        {preset.allowsCustomEndpoint ? null : <PillButton label="Get a key" variant="plain" onPress={() => void Linking.openURL(preset.docsURL)} />}
      </View>
    </SettingsPage>
  )
}
