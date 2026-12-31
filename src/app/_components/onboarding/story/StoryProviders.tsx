'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, KeyRound, Laptop, Loader2 } from 'lucide-react'
import { Button, Input } from '@overlay/ui/primitives'
import { ProviderLogo } from '@overlay/ui/ai'
import type { LocalModelProvider, LocalSetupScan } from '@overlay/desktop-bridge'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { useLocalModelKeys } from '@/components/desktop/useLocalThreads'
import { useByokModels } from '@/components/providers/useByokModels'
import { ConnectProviderDialog } from '@/features/settings/components/ConnectProviderDialog'
import { OPENCODE_SUBSCRIPTION_ID } from '@/features/settings/components/OpenCodeSubscriptionPanel'
import { useProviderOptions } from '@/features/settings/components/use-provider-options'
import { subscriptionLogo } from '@/features/settings/components/subscription-connection-client'
import { PILL, StoryActions, StoryDone, StoryRow } from './StoryList'
import styles from './story.module.css'

/** The story's "connect your AI" answer: subscriptions, API keys and, on Overlay Desktop, keys kept on this computer. */

export const storyError = (value: unknown, fallback: string) => (value instanceof Error ? value.message : fallback)

export function StoryProviders({ workspaceId, workspaceName, scope = 'personal', recommend, onAnswer }: {
  workspaceId: string
  workspaceName: string
  /** Who can use it: only this person, or everyone in the workspace. A workspace has its own; nothing carries over. */
  scope?: 'personal' | 'workspace'
  /** The plan to list first, with why. */
  recommend?: { provider: string; label: string }
  /** The names of what is connected; empty when skipped. */
  onAnswer(names: string[]): void
}) {
  const bridge = useDesktopBridge()
  const desktop = scope === 'personal' ? bridge : null
  const { connections, refresh, error: connectionsError } = useByokModels()
  const [more, setMore] = useState(false)
  const [local, setLocal] = useState(false)
  const [localNames, setLocalNames] = useState<string[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const connected = connections.filter((item) => item.status === 'active' && !item.isDefault && (scope === 'personal' || item.scope === 'workspace'))
  const { options, checking, unavailable, retry } = useProviderOptions(workspaceId, connected)
  // An OpenCode key only ever works for the person who added it.
  const usable = scope === 'workspace' ? options.filter((provider) => provider.id !== OPENCODE_SUBSCRIPTION_ID) : options
  const recommended = (id: string) => id === recommend?.provider
  const offered = recommend ? [...usable].sort((a, b) => Number(recommended(b.id)) - Number(recommended(a.id))) : usable
  const names = [...connected.map((item) => item.displayName), ...localNames]
  const shown = more ? offered : offered.slice(0, 3)
  return <div className={styles.panel}>
    {connected.length || checking || offered.length ? <div className={styles.list}>
      {connected.map((item) => <StoryRow key={item._id} title={item.displayName} icon={<ProviderLogo provider={subscriptionLogo(item.providerId)} size={20} />} end={<StoryDone>Connected</StoryDone>} />)}
      {checking ? <StoryRow title="Checking which plans you can connect" icon={<Loader2 size={18} className="animate-spin motion-reduce:animate-none" />} /> : null}
      {checking ? null : shown.map((provider) => <StoryRow key={provider.id} title={recommended(provider.id) ? <>{provider.label}<span className={styles.tag}>{recommend!.label}</span></> : provider.label} detail={provider.description}
        icon={<ProviderLogo provider={subscriptionLogo(provider.id)} size={20} />}
        end={<Button variant="secondary" size="sm" className={PILL} aria-label={`Connect ${provider.label}`} onClick={() => setSelected(provider.id)}>Connect</Button>} />)}
      {!checking && offered.length > 3 ? <Button variant="ghost" className="h-11 w-full rounded-none text-[13px] font-normal" aria-expanded={more} onClick={() => setMore(!more)}>
        {more ? 'Show fewer' : `${offered.length - 3} more ${offered.length === 4 ? 'plan' : 'plans'}`}{more ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
      </Button> : null}
    </div> : null}
    <div className={styles.list}>
      <StoryRow title="API key" detail="OpenRouter, Vercel AI Gateway, Groq and more" icon={<KeyRound size={18} strokeWidth={1.75} />}
        end={<Button variant="secondary" size="sm" className={PILL} onClick={() => setSelected('api-key')}>Add key</Button>} />
      {desktop?.info.capabilities.includes('localThreads') ? <StoryRow title="A key only on this computer" detail="Stays in your keychain, for private threads" icon={<Laptop size={18} strokeWidth={1.75} />}
        end={<Button variant="secondary" size="sm" className={PILL} aria-expanded={local} onClick={() => setLocal(!local)}>{local ? 'Hide' : 'Choose'}</Button>} /> : null}
    </div>
    {local ? <LocalKeys onAdded={(name) => setLocalNames((current) => [...new Set([...current, name])])} /> : null}
    {unavailable ? <p role="status" className="text-right text-xs text-muted-foreground">Signing in with a plan isn’t available right now. You can add an API key instead. <Button variant="link" size="xs" onClick={retry}>Try again</Button></p> : null}
    {connectionsError ? <p role="alert" className="text-right text-xs text-destructive">{connectionsError}</p> : null}
    <StoryActions>
      {names.length ? <Button variant="primary" size="sm" className={PILL} onClick={() => onAnswer(names)}>Continue</Button>
        : <Button variant="ghost" size="sm" className={PILL} onClick={() => onAnswer([])}>Skip for now</Button>}
    </StoryActions>
    {selected ? <ConnectProviderDialog scope={scope} setup={{ provider: selected, workspaceId, workspaceName }} onClose={() => setSelected(null)} onConnected={refresh} /> : null}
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
        const icon = <ProviderLogo provider={provider} size={20} />
        if (keys?.[provider] || added[provider]) return <StoryRow key={provider} icon={icon} title={PROVIDER_LABEL[provider]} end={<StoryDone>In your keychain</StoryDone>} />
        if (adding === provider) return <div key={provider} className={styles.row}>
          <span className={styles.rowIcon}>{icon}</span>
          <Input autoFocus type="password" value={draft} placeholder={`${PROVIDER_LABEL[provider]} API key`} aria-label={`${PROVIDER_LABEL[provider]} API key`} onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') save(provider) }} />
          <Button size="sm" variant="primary" className={PILL} disabled={draft.trim().length < 8 || busy !== null} onClick={() => save(provider)}>{busy === provider ? <Loader2 className="size-3 animate-spin" /> : null}Save</Button>
          <Button size="sm" variant="ghost" className={PILL} onClick={() => { setAdding(null); setDraft('') }}>Cancel</Button>
        </div>
        return <StoryRow key={provider} icon={icon} title={PROVIDER_LABEL[provider]}
          detail={found ? <>Found <span className="font-mono">{found.variable}</span> on this computer, ending <span className="font-mono">{found.hint}</span></> : undefined}
          end={found
            ? <Button size="sm" variant="secondary" className={PILL} disabled={busy !== null} onClick={() => void attempt(provider, () => setupBridge!.call('localSetup.useShellKey', { provider }))}>{busy === provider ? <Loader2 className="size-3 animate-spin" /> : null}Use this key</Button>
            : <Button size="sm" variant="secondary" className={PILL} disabled={busy !== null} onClick={() => { setAdding(provider); setDraft('') }}>Add key</Button>} />
      })}
    </div>
    {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
  </div>
}
