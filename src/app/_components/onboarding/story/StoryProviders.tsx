'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronUp, KeyRound, Laptop, Loader2 } from 'lucide-react'
import { Button, Input } from '@overlay/ui/primitives'
import { ProviderLogo } from '@overlay/ui/ai'
import type { LocalModelProvider, LocalSetupScan } from '@overlay/desktop-bridge'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { useLocalModelKeys } from '@/components/desktop/useLocalThreads'
import { useByokModels } from '@/components/providers/useByokModels'
import { ConnectProviderDialog } from '@/features/settings/components/ConnectProviderDialog'
import { OPENCODE_SUBSCRIPTION_OPTION } from '@/features/settings/components/OpenCodeSubscriptionPanel'
import { subscriptionLogo, subscriptionRequest, type SubscriptionAvailability } from '@/features/settings/components/subscription-connection-client'
import styles from './story.module.css'

/** The story's "connect your AI" answer: subscriptions, API keys and, on Overlay Desktop, keys kept on this computer. */

/** One row of a story list: an icon, a title with an optional detail, and what the person can do. */
export function StoryRow({ icon, title, detail, end }: { icon: ReactNode; title: ReactNode; detail?: ReactNode; end?: ReactNode }) {
  return <div className={styles.row}>
    <span className={styles.rowIcon}>{icon}</span>
    <span className="min-w-0 flex-1">
      <b className="block truncate text-[13px] font-medium">{title}</b>
      {detail ? <span className="block text-xs text-muted-foreground">{detail}</span> : null}
    </span>
    {end}
  </div>
}

export function StoryDone({ children }: { children: ReactNode }) {
  return <span className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground"><Check size={13} />{children}</span>
}

export const storyError = (value: unknown, fallback: string) => (value instanceof Error ? value.message : fallback)

export function StoryProviders({ workspaceId, workspaceName, onAnswer }: {
  workspaceId: string
  workspaceName: string
  /** The names of what is connected; empty when skipped. */
  onAnswer(names: string[]): void
}) {
  const desktop = useDesktopBridge()
  const { connections, refresh, error: connectionsError } = useByokModels()
  const [availability, setAvailability] = useState<SubscriptionAvailability | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [more, setMore] = useState(false)
  const [local, setLocal] = useState(false)
  const [localNames, setLocalNames] = useState<string[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  useEffect(() => {
    const abort = new AbortController()
    void subscriptionRequest<SubscriptionAvailability>(undefined, { workspaceId, signal: abort.signal })
      .then(setAvailability, () => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [workspaceId, attempt])

  const connected = connections.filter((item) => item.status === 'active' && !item.isDefault)
  const offered = [...(availability?.available ? availability.providers.filter((provider) => provider.enabled) : []), OPENCODE_SUBSCRIPTION_OPTION]
    .filter((provider) => !connected.some((item) => item.providerId === `subscription:${provider.id}`))
  const unavailable = failed || availability?.available === false
  const names = [...connected.map((item) => item.displayName), ...localNames]
  return <div className="flex flex-col gap-3">
    <div className={styles.list}>
      {connected.map((item) => <StoryRow key={item._id} title={item.displayName} icon={<ProviderLogo provider={subscriptionLogo(item.providerId)} size={16} />} end={<StoryDone>Connected</StoryDone>} />)}
      {!availability && !failed ? <StoryRow title="Checking which plans you can connect" icon={<Loader2 size={15} className="animate-spin" />} /> : null}
      {availability || failed ? offered.slice(0, more ? offered.length : 3).map((provider) => <StoryRow key={provider.id} title={provider.label} detail={provider.description}
        icon={<ProviderLogo provider={subscriptionLogo(provider.id)} size={16} />}
        end={<Button variant="outline" size="xs" aria-label={`Connect ${provider.label}`} onClick={() => setSelected(provider.id)}>Connect</Button>} />) : null}
      {offered.length > 3 ? <Button variant="ghost" size="sm" className="w-full rounded-none font-normal text-muted-foreground" onClick={() => setMore(!more)}>
        {more ? 'Show fewer' : 'More plans'}{more ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
      </Button> : null}
      <StoryRow title="API key" detail="Anthropic, OpenAI, Google, OpenRouter and more" icon={<KeyRound size={15} />}
        end={<Button variant="outline" size="xs" onClick={() => setSelected('api-key')}>Add key</Button>} />
      {desktop?.info.capabilities.includes('localThreads') ? <StoryRow title="A key only on this computer" detail="Stays in your keychain, for private threads" icon={<Laptop size={15} />}
        end={<Button variant="outline" size="xs" aria-expanded={local} onClick={() => setLocal(!local)}>{local ? 'Hide' : 'Choose'}</Button>} /> : null}
    </div>
    {local ? <LocalKeys onAdded={(name) => setLocalNames((current) => [...new Set([...current, name])])} /> : null}
    {unavailable ? <p role="status" className="text-xs text-muted-foreground">Signing in with a plan isn’t available right now. You can add an API key instead. <Button variant="link" size="xs" onClick={() => { setFailed(false); setAvailability(null); setAttempt((value) => value + 1) }}>Try again</Button></p> : null}
    {connectionsError ? <p role="alert" className="text-xs text-destructive">{connectionsError}</p> : null}
    <div className="flex items-center gap-2">
      {names.length ? <Button variant="primary" size="sm" onClick={() => onAnswer(names)}>Continue</Button>
        : <Button variant="ghost" size="sm" onClick={() => onAnswer([])}>Skip for now</Button>}
    </div>
    {selected ? <ConnectProviderDialog scope="personal" setup={{ provider: selected, workspaceId, workspaceName }} onClose={() => setSelected(null)} onConnected={refresh} /> : null}
  </div>
}

const PROVIDER_LABEL: Record<LocalModelProvider, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', openrouter: 'OpenRouter' }

function LocalKeys({ onAdded }: { onAdded(name: string): void }) {
  const desktop = useDesktopBridge()
  const setupBridge = desktop?.info.capabilities.includes('localSetup') ? desktop.bridge : null
  const { keys, setKey } = useLocalModelKeys()
  const [scan, setScan] = useState<LocalSetupScan | null>(null)
  const [adding, setAdding] = useState<LocalModelProvider | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<LocalModelProvider | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<Partial<Record<LocalModelProvider, boolean>>>({})
  useEffect(() => {
    if (!setupBridge) return
    let live = true
    void setupBridge.call('localSetup.scan', undefined).then((value) => { if (live) setScan(value) }).catch(() => undefined)
    return () => { live = false }
  }, [setupBridge])
  const attempt = useCallback(async (provider: LocalModelProvider, work: () => Promise<unknown>) => {
    setBusy(provider); setError(null)
    try {
      await work()
      setAdded((current) => ({ ...current, [provider]: true })); setAdding(null); setDraft('')
      onAdded(`${PROVIDER_LABEL[provider]} key`)
    } catch (failure) { setError(storyError(failure, 'That key didn’t work.')) }
    finally { setBusy(null) }
  }, [onAdded])
  const save = (provider: LocalModelProvider) => { if (draft.trim().length >= 8 && !busy) void attempt(provider, () => setKey(provider, draft.trim())) }
  return <div className="flex flex-col gap-2">
    <div className={styles.list}>
      {(Object.keys(PROVIDER_LABEL) as LocalModelProvider[]).map((provider) => {
        const found = scan?.shellKeys.find((key) => key.provider === provider)
        const icon = <ProviderLogo provider={provider} size={16} />
        if (keys?.[provider] || added[provider]) return <StoryRow key={provider} icon={icon} title={PROVIDER_LABEL[provider]} end={<StoryDone>In your keychain</StoryDone>} />
        if (adding === provider) return <div key={provider} className={styles.row}>
          <span className={styles.rowIcon}>{icon}</span>
          <Input autoFocus type="password" value={draft} placeholder={`${PROVIDER_LABEL[provider]} API key`} aria-label={`${PROVIDER_LABEL[provider]} API key`} onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') save(provider) }} />
          <Button size="xs" variant="primary" disabled={draft.trim().length < 8 || busy !== null} onClick={() => save(provider)}>{busy === provider ? <Loader2 className="size-3 animate-spin" /> : null}Save</Button>
          <Button size="xs" variant="ghost" onClick={() => { setAdding(null); setDraft('') }}>Cancel</Button>
        </div>
        return <StoryRow key={provider} icon={icon} title={PROVIDER_LABEL[provider]}
          detail={found ? <>Found <span className="font-mono">{found.variable}</span> on this computer, ending <span className="font-mono">{found.hint}</span></> : undefined}
          end={found
            ? <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => void attempt(provider, () => setupBridge!.call('localSetup.useShellKey', { provider }))}>{busy === provider ? <Loader2 className="size-3 animate-spin" /> : null}Use this key</Button>
            : <Button size="xs" variant="outline" disabled={busy !== null} onClick={() => { setAdding(provider); setDraft('') }}>Add key</Button>} />
      })}
    </div>
    {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
  </div>
}
