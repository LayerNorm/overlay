'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronUp, KeyRound, Laptop, Loader2 } from 'lucide-react'
import { Button, Input } from '@overlay/ui/primitives'
import { ProviderLogo } from '@overlay/ui/ai'
import type { LocalModelProvider, LocalSetupScan } from '@overlay/desktop-bridge'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { useLocalModelKeys } from '@/components/desktop/useLocalThreads'
import { StageButton } from '@/components/stage/Stage'
import { useByokModels } from '@/components/providers/useByokModels'
import { ConnectProviderDialog } from '@/features/settings/components/ConnectProviderDialog'
import { useProviderOptions } from '@/features/settings/components/use-provider-options'
import { subscriptionLogo } from '@/features/settings/components/subscription-connection-client'
import styles from './story.module.css'

/** Onboarding's "bring your AI" answer: subscriptions, API keys and, on Overlay Desktop, keys kept on this computer. */

/** One row of an onboarding list: an icon, a title with an optional detail, and what the person can do. */
export function StoryRow({ icon, title, detail, end, lit }: { icon: ReactNode; title: ReactNode; detail?: ReactNode; end?: ReactNode; /** On the tour, rows light up in turn. */ lit?: boolean }) {
  return <div className={styles.row} data-lit={lit}>
    <span className={styles.rowIcon}>{icon}</span>
    <span className="min-w-0 flex-1">
      <b className="block truncate text-sm font-medium">{title}</b>
      {detail ? <span className="block text-[12.5px] leading-[17px] text-muted-foreground">{detail}</span> : null}
    </span>
    {end}
  </div>
}

export function StoryDone({ children }: { children: ReactNode }) {
  return <span className="flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap text-emerald-700 dark:text-emerald-400"><Check size={15} />{children}</span>
}

export const storyError = (value: unknown, fallback: string) => (value instanceof Error ? value.message : fallback)

export function StoryProviders({ workspaceId, workspaceName, onAnswer }: {
  workspaceId: string
  workspaceName: string
  onAnswer(): void
}) {
  const desktop = useDesktopBridge()
  const { connections, refresh, error: connectionsError } = useByokModels()
  const [more, setMore] = useState(false)
  const [local, setLocal] = useState(false)
  const [localAdded, setLocalAdded] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const connected = connections.filter((item) => item.status === 'active' && !item.isDefault)
  const { options: offered, checking, unavailable, retry } = useProviderOptions(workspaceId, connected)
  const any = connected.length > 0 || localAdded
  return <>
    <div className={styles.list}>
      {connected.map((item) => <StoryRow key={item._id} title={item.displayName} icon={<ProviderLogo provider={subscriptionLogo(item.providerId)} size={16} />} end={<StoryDone>Connected</StoryDone>} />)}
      {checking ? <StoryRow title="Checking which plans you can connect" icon={<Loader2 size={15} className="animate-spin" />} /> : null}
      {!checking ? offered.slice(0, more ? offered.length : 3).map((provider) => <StoryRow key={provider.id} title={provider.label} detail={provider.description}
        icon={<ProviderLogo provider={subscriptionLogo(provider.id)} size={16} />}
        end={<Button variant="secondary" size="sm" className="rounded-full" aria-label={`Connect ${provider.label}`} onClick={() => setSelected(provider.id)}>Connect</Button>} />) : null}
      <StoryRow title="API key" detail="OpenRouter, Vercel AI Gateway, Groq and more" icon={<KeyRound size={15} />}
        end={<Button variant="secondary" size="sm" className="rounded-full" onClick={() => setSelected('api-key')}>Add key</Button>} />
      {desktop?.info.capabilities.includes('localThreads') ? <StoryRow title="A key only on this computer" detail="Stays in your keychain, for private threads" icon={<Laptop size={15} />}
        end={<Button variant="secondary" size="sm" className="rounded-full" aria-expanded={local} onClick={() => setLocal(!local)}>{local ? 'Hide' : 'Choose'}</Button>} /> : null}
      {offered.length > 3 ? <Button variant="ghost" className={styles.more} onClick={() => setMore(!more)}>
        {more ? 'Show fewer' : `Show ${offered.length - 3} more`}{more ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
      </Button> : null}
    </div>
    {local ? <LocalKeys onAdded={() => setLocalAdded(true)} /> : null}
    {unavailable ? <p role="status" className={styles.note}><span>Signing in with a plan isn’t available right now. You can add an API key instead. <Button variant="link" size="xs" onClick={retry}>Try again</Button></span></p> : null}
    {connectionsError ? <p role="alert" className={styles.problem}>{connectionsError}</p> : null}
    <StageButton variant={any ? 'primary' : 'outline'} onClick={onAnswer}>{any ? 'Continue' : 'Skip for now'}</StageButton>
    {selected ? <ConnectProviderDialog scope="personal" setup={{ provider: selected, workspaceId, workspaceName }} onClose={() => setSelected(null)} onConnected={refresh} /> : null}
  </>
}

const PROVIDER_LABEL: Record<LocalModelProvider, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', openrouter: 'OpenRouter' }

function LocalKeys({ onAdded }: { onAdded(): void }) {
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
      onAdded()
    } catch (failure) { setError(storyError(failure, 'That key didn’t work.')) }
    finally { setBusy(null) }
  }, [onAdded])
  const save = (provider: LocalModelProvider) => { if (draft.trim().length >= 8 && !busy) void attempt(provider, () => setKey(provider, draft.trim())) }
  return <>
    <div className={styles.list}>
      {(Object.keys(PROVIDER_LABEL) as LocalModelProvider[]).map((provider) => {
        const found = scan?.shellKeys.find((key) => key.provider === provider)
        const icon = <ProviderLogo provider={provider} size={16} />
        if (keys?.[provider] || added[provider]) return <StoryRow key={provider} icon={icon} title={PROVIDER_LABEL[provider]} end={<StoryDone>In your keychain</StoryDone>} />
        if (adding === provider) return <div key={provider} className={styles.row}>
          <span className={styles.rowIcon}>{icon}</span>
          <Input autoFocus type="password" value={draft} placeholder={`${PROVIDER_LABEL[provider]} API key`} aria-label={`${PROVIDER_LABEL[provider]} API key`} onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') save(provider) }} />
          <Button size="sm" variant="primary" className="rounded-full" disabled={draft.trim().length < 8 || busy !== null} onClick={() => save(provider)}>{busy === provider ? <Loader2 className="size-3 animate-spin" /> : null}Save</Button>
          <Button size="sm" variant="ghost" className="rounded-full" onClick={() => { setAdding(null); setDraft('') }}>Cancel</Button>
        </div>
        return <StoryRow key={provider} icon={icon} title={PROVIDER_LABEL[provider]}
          detail={found ? <>Found <span className="font-mono">{found.variable}</span> on this computer, ending <span className="font-mono">{found.hint}</span></> : undefined}
          end={found
            ? <Button size="sm" variant="secondary" className="rounded-full" disabled={busy !== null} onClick={() => void attempt(provider, () => setupBridge!.call('localSetup.useShellKey', { provider }))}>{busy === provider ? <Loader2 className="size-3 animate-spin" /> : null}Use this key</Button>
            : <Button size="sm" variant="secondary" className="rounded-full" disabled={busy !== null} onClick={() => { setAdding(provider); setDraft('') }}>Add key</Button>} />
      })}
    </div>
    {error ? <p role="alert" className={styles.problem}>{error}</p> : null}
  </>
}
