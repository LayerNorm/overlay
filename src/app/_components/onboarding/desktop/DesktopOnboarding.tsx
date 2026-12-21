'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Building2, Check, CircleCheck, Folder, FolderPlus, ChevronDown, ChevronUp, Link2, KeyRound, Laptop, Loader2, Lock, Monitor, MousePointerClick, User } from 'lucide-react'
import { Button, Checkbox, Input, Switch } from '@overlay/ui/primitives'
import { ProviderLogo } from '@overlay/ui/ai'
import type { LocalModelProvider, LocalSetupScan } from '@overlay/desktop-bridge'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { LocalSetupList, useLocalSetupImport } from '@/components/desktop/LocalSetupList'
import { useLocalModelKeys } from '@/components/desktop/useLocalThreads'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { folderName } from '@/components/desktop/this-computer'
import { useLiveWorkspaceBilling } from '@/hooks/use-billing'
import { workspaceClient } from '@/features/workspaces/lib/workspace-client'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { FREE_PLAN_LIMIT_LABELS, PLAN_TIER_MIN_AMOUNT_CENTS, type PaidPlanTier } from '@/shared/billing/billing-pricing'
import { currentLegalAcceptancePayload, LEGAL_DOCUMENTS } from '@/shared/legal/legal-documents'
import { identityRequest } from '@/hooks/useIdentityProfile'
import { useWorkspacePlanTier } from '@/hooks/use-workspace-scope'
import { normalizeByokConnectionsPayload } from '@/components/providers/useByokModels'
import { ACTIVE_WORKSPACE_HEADER } from '@/shared/workspaces/constants'
import type { ByokConnectionRow } from '@/shared/ai/gateway/byok-model-conversion'
import { ConnectProviderDialog } from '@/features/settings/components/ConnectProviderDialog'
import { subscriptionLogo, subscriptionRequest, type SubscriptionAvailability, type SubscriptionScope } from '@/features/settings/components/subscription-connection-client'
import { OPENCODE_SUBSCRIPTION_OPTION } from '@/features/settings/components/OpenCodeSubscriptionPanel'
import { skipOnboarding } from '../onboarding-client'
import { loadDesktopBridgeContract } from '@/components/desktop/desktop-bridge-loader'
import { DESKTOP_ROLES, desktopSetupSteps, readDesktopSetup, writeDesktopSetup, type DesktopSetupState, type DesktopSetupStep } from './desktop-setup-state'

export function DesktopOnboarding({ userId, userName, personalWorkspaceId }: {
  userId: string
  userName: string
  personalWorkspaceId: string
}) {
  const desktop = useDesktopBridge()
  const capabilities = desktop?.info.capabilities
  const steps = useMemo(() => desktopSetupSteps(capabilities ?? []), [capabilities])
  const [state, setState] = useState<DesktopSetupState>(() => readDesktopSetup(userId, userName, personalWorkspaceId))
  const update = useCallback((patch: Partial<DesktopSetupState>) => setState((current) => {
    const next = { ...current, ...patch }
    writeDesktopSetup(userId, next)
    return next
  }), [userId])
  const step: DesktopSetupStep = steps.includes(state.step) ? state.step : steps[0]!
  const index = steps.indexOf(step)
  const go = (offset: number) => update({ step: steps[Math.min(steps.length - 1, Math.max(0, index + offset))]! })
  // Until the app's bridge answers, which screens exist is unknown; don't fall back to the first one.
  if (!capabilities) return <div className="grid h-full place-items-center bg-background"><Loader2 size={18} className="animate-spin text-(--muted)" /></div>

  const finish = async (planTier: PaidPlanTier | null, billingInitialized: boolean) => {
    if (state.name.trim() !== userName.trim()) {
      await identityRequest('/api/v1/account/profile', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: state.name.trim() }),
      })
    }
    // Use the normal billing return page. The web onboarding payment component won't be mounted.
    let checkout: string | undefined
    if (planTier) {
      if (!billingInitialized) await overlayAppClient.workspaces.initializeBilling(state.workspaceId)
      const { url } = await overlayAppClient.workspaces.createBillingCheckout(state.workspaceId, {
        planTier, planAmountCents: PLAN_TIER_MIN_AMOUNT_CENTS[planTier], topUpAmountCents: 800, autoTopUpEnabled: false,
        ...currentLegalAcceptancePayload(),
      })
      if (!url) throw new Error('Checkout could not be opened. You can subscribe from Settings.')
      checkout = url
    }
    // Checkout opens in the system browser. Neither surface should start a task conversation.
    if (state.originId) await workspaceClient.activate(state.workspaceId)
    await skipOnboarding(state.workspaceId)
    writeDesktopSetup(userId, null)
    if (checkout) {
      const contract = await loadDesktopBridgeContract()
      if (!contract) throw new Error('Could not open payment. Please try again.')
      await contract.openExternal(checkout)
    }
    window.location.replace('/app')
  }

  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      <div className="desktop-home-drag h-10 shrink-0" aria-hidden />
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6">
        <div key={step} className={`desktop-home-enter my-auto w-full py-6 ${step === 'who' || step === 'about' ? 'max-w-[520px]' : 'max-w-[640px]'}`}>
          {step === 'who' ? <WhoStep state={state} update={update} personalWorkspaceId={personalWorkspaceId} onNext={() => go(1)} /> : null}
          {step === 'about' ? <AboutStep state={state} update={update} onBack={() => go(-1)} onNext={() => go(1)} /> : null}
          {step === 'setup' ? <SetupStep workspaceId={state.workspaceId} onBack={() => go(-1)} onNext={() => go(1)} /> : null}
          {step === 'models' ? <ModelsStep state={state} onBack={() => go(-1)} onNext={() => go(1)} /> : null}
          {step === 'computer' ? <ComputerStep workspaceId={state.workspaceId} onBack={() => go(-1)} onNext={() => go(1)} /> : null}
          {step === 'plan' ? <PlanStep state={state} onBack={() => go(-1)} onFinish={finish} /> : null}
        </div>
      </div>
      <div className="flex shrink-0 justify-center gap-1.5 pb-5 pt-3" aria-hidden>
        {steps.map((name) => <span key={name} className={`size-1.5 rounded-full ${name === step ? 'bg-(--muted)' : 'bg-(--border)'}`} />)}
      </div>
    </div>
  )
}

function Heading({ title, detail, mark = false }: { title: string; detail: string; mark?: boolean }) {
  return <>
    {mark ? <OverlayMark className="mb-5 size-7 text-foreground" /> : null}
    <h1 className="text-[22px] font-semibold leading-7 tracking-[-0.01em]">{title}</h1>
    <p className="mt-1.5 text-sm text-(--muted)">{detail}</p>
  </>
}

function Actions({ onBack, onSkip, next, nextLabel = 'Continue', nextDisabled = false, busy = false }: {
  onBack?: () => void; onSkip?: () => void; next(): void; nextLabel?: string; nextDisabled?: boolean; busy?: boolean
}) {
  return <div className="mt-7 flex items-center gap-2">
    {onBack ? <Button variant="ghost" onClick={onBack} disabled={busy}><ArrowLeft size={16} strokeWidth={1.75} />Back</Button> : null}
    <span className="flex-1" />
    {onSkip ? <Button variant="ghost" onClick={onSkip} disabled={busy}>Skip</Button> : null}
    <Button variant="primary" onClick={next} disabled={nextDisabled || busy}>{busy ? <Loader2 size={16} className="animate-spin" /> : null}{nextLabel}</Button>
  </div>
}

function Choice({ pressed, icon, title, detail, onClick, disabled = false }: {
  pressed: boolean; icon: React.ReactNode; title: string; detail: string; onClick(): void; disabled?: boolean
}) {
  return (
    <Button variant="outline" aria-pressed={pressed} disabled={disabled} onClick={onClick}
      className={`h-auto flex-col items-stretch justify-start gap-3 rounded-[10px] bg-(--surface-elevated) p-3.5 text-left font-normal ${pressed ? 'border-(--muted-light)' : ''}`}>
      <span className="flex items-start justify-between">
        <span className="grid size-8 place-items-center rounded-lg bg-(--surface-subtle) text-(--muted)">{icon}</span>
        <span className={`grid size-4 place-items-center rounded-full border-[1.5px] ${pressed ? 'border-foreground' : 'border-(--muted-light)'}`}>
          {pressed ? <span className="size-2 rounded-full bg-foreground" /> : null}
        </span>
      </span>
      <span><span className="block text-sm font-medium">{title}</span><span className="mt-0.5 block text-[13px] leading-[18px] text-(--muted)">{detail}</span></span>
    </Button>
  )
}

function Row({ icon, title, detail, end }: { icon: React.ReactNode; title: React.ReactNode; detail?: React.ReactNode; end?: React.ReactNode }) {
  return <div className="flex min-h-14 items-center gap-3 px-3.5 py-3">
    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-(--surface-subtle) text-(--muted)">{icon}</span>
    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{title}</span>{detail ? <span className="mt-px block text-xs leading-[17px] text-(--muted)">{detail}</span> : null}</span>
    {end}
  </div>
}

const List = ({ children, className = '' }: { children: React.ReactNode; className?: string }) =>
  <div className={`divide-y divide-(--border) overflow-hidden rounded-[10px] border border-(--border) bg-(--surface-elevated) ${className}`}>{children}</div>
const Label = ({ children, optional = false }: { children: React.ReactNode; optional?: boolean }) =>
  <p className="mb-2 mt-6 text-[13px] font-medium">{children}{optional ? <span className="font-normal text-(--muted-light)"> optional</span> : null}</p>
const Done = ({ children }: { children: React.ReactNode }) =>
  <span className="inline-flex items-center gap-1.5 text-xs text-(--muted)"><CircleCheck size={14} className="text-emerald-500" />{children}</span>
const ErrorLine = ({ error }: { error: string | null }) => error ? <p role="alert" className="mt-3 text-xs text-red-500">{error}</p> : null
const errorText = (value: unknown, fallback: string) => value instanceof Error ? value.message : fallback

function WhoStep({ state, update, personalWorkspaceId, onNext }: {
  state: DesktopSetupState; update(patch: Partial<DesktopSetupState>): void; personalWorkspaceId: string; onNext(): void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const next = async () => {
    if (!state.forTeam) { update({ workspaceId: personalWorkspaceId }); onNext(); return }
    if (state.workspaceId !== personalWorkspaceId) { onNext(); return }
    setBusy(true); setError(null)
    try {
      const created = await workspaceClient.create({ name: state.workspaceName.trim() }, { idempotencyKey: `desktop-setup:${personalWorkspaceId}:team` })
      update({ workspaceId: created.workspace.id, originId: personalWorkspaceId, step: 'about' })
    } catch (failure) {
      setError(errorText(failure, 'Could not create the workspace. Try again.'))
    } finally { setBusy(false) }
  }
  return <>
    <Heading mark title="Who is this workspace for?" detail="You can invite people later either way" />
    <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <Choice pressed={!state.forTeam} icon={<User size={16} strokeWidth={1.75} />} title="Just me" detail="Your agents, files and notes" onClick={() => update({ forTeam: false })} />
      <Choice pressed={state.forTeam} icon={<Building2 size={16} strokeWidth={1.75} />} title="My team" detail="Shared agents, channels and work" onClick={() => update({ forTeam: true })} />
    </div>
    {state.forTeam ? <>
      <Label>Workspace name</Label>
      <Input autoFocus value={state.workspaceName} placeholder="Northwind" maxLength={80} disabled={state.workspaceId !== personalWorkspaceId}
        onChange={(event) => update({ workspaceName: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter' && state.workspaceName.trim()) void next() }} />
      <p className="mt-2 text-xs text-(--muted)">Team workspaces are on the paid plan.</p>
    </> : null}
    <ErrorLine error={error} />
    <Actions next={() => void next()} busy={busy} nextDisabled={state.forTeam && !state.workspaceName.trim()} />
  </>
}

function AboutStep({ state, update, onBack, onNext }: { state: DesktopSetupState; update(patch: Partial<DesktopSetupState>): void; onBack(): void; onNext(): void }) {
  const custom = !DESKTOP_ROLES.includes(state.about as typeof DESKTOP_ROLES[number])
  const initials = state.name.trim().split(/\s+/).map((word) => word[0]).join('').slice(0, 2).toUpperCase() || '?'
  return <>
    <Heading title="About you" detail="Choose how you’d like to be addressed and what you do" />
    <div className="mt-6 flex items-end gap-3">
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-(--surface-subtle) font-medium text-(--muted)">{initials}</span>
      <label className="flex-1"><span className="mb-2 block text-[13px] font-medium">Your name</span>
        <Input value={state.name} maxLength={80} onChange={(event) => update({ name: event.target.value })} /></label>
    </div>
    <Label>What kind of work do you do?</Label>
    <div className="flex flex-wrap gap-1.5">
      {DESKTOP_ROLES.map((role) => (
        <Button key={role} variant="outline" size="sm" aria-pressed={state.about === role} onClick={() => update({ about: role })}
          className={`rounded-full font-normal ${state.about === role ? 'border-(--muted-light) bg-(--surface-subtle)' : ''}`}>{role}</Button>
      ))}
    </div>
    <Input className="mt-2.5" placeholder="Or describe it in your own words" maxLength={500} value={custom ? state.about : ''}
      onChange={(event) => update({ about: event.target.value })} />
    <Actions onBack={onBack} next={onNext} nextDisabled={!state.name.trim() || !state.about.trim()} />
  </>
}

function SetupStep({ workspaceId, onBack, onNext }: { workspaceId: string; onBack(): void; onNext(): void }) {
  const { available, scan, picked, toggle, busy, error, result, importPicked } = useLocalSetupImport(workspaceId)
  const next = async () => { if (!available || !picked.size || await importPicked()) onNext() }
  if (!scan) return <>
    <Heading title="Bring your setup" detail="Looking for Claude Code, Codex, Claude Desktop, Cursor and Gemini CLI on this computer" />
    <div className="mt-7 flex flex-col items-center gap-2.5 py-10 text-[13px] text-(--muted)"><Loader2 size={18} className="animate-spin" />Checking known settings files…</div>
    <Actions onBack={onBack} onSkip={onNext} next={onNext} nextDisabled />
  </>
  if (!scan.apps.length) return <>
    <Heading title="Bring your setup" detail="Overlay didn’t find Claude Code, Codex, Claude Desktop, Cursor or Gemini CLI settings on this computer." />
    <p className="mt-4 text-[13px] text-(--muted)">You can import them later from Settings → Import once you set one up.</p>
    <Actions onBack={onBack} next={onNext} />
  </>
  return <>
    <Heading title="Bring your setup" detail="We found AI tools on this computer. Choose what Overlay should bring in." />
    <LocalSetupList className="mt-5" scan={scan} picked={picked} busy={busy} onToggle={toggle} />
    <p className="mt-3.5 flex gap-2 text-xs leading-[18px] text-(--muted)"><Lock size={14} className="mt-px shrink-0" />
      Overlay read these settings on this computer and changed nothing. Only what you tick goes to your workspace; servers that run on this computer and tokens you leave unticked stay here.</p>
    {result?.failed.length ? <p role="alert" className="mt-3 text-xs text-red-500">
      Imported {result.imported.length}. {result.failed.map((item) => `${item.name}: ${item.error}`).join(' ')}</p> : null}
    <ErrorLine error={error} />
    <Actions onBack={onBack} onSkip={onNext} next={() => void next()} busy={busy}
      nextLabel={picked.size ? `${result?.failed.length ? 'Retry' : 'Import'} ${picked.size} ${picked.size === 1 ? 'item' : 'items'}` : 'Continue'} />
  </>
}

function SubscriptionChoices({ availability, error, providers, more, onSelect, onToggle, onRetry }: {
  availability?: SubscriptionAvailability
  error: boolean
  providers: SubscriptionAvailability['providers']
  more: boolean
  onSelect(id: string): void
  onToggle(): void
  onRetry(): void
}) {
  return <>
    {!availability && !error && <p role="status" className="text-sm text-muted-foreground">Loading subscriptions…</p>}
    {error || availability?.available === false ? <p role="status" className="mb-3 text-sm text-muted-foreground">Subscription sign-in is unavailable. You can add an API key or connect later in Settings. <Button variant="link" onClick={onRetry}>Retry</Button></p> : null}
    {(availability || error) && providers.length > 0 && <List>{providers.slice(0, more ? providers.length : 3).map(provider =>
      <Row key={provider.id} title={provider.label} detail={provider.description}
        icon={<ProviderLogo provider={subscriptionLogo(provider.id)} size={18} />}
        end={<Button variant="outline" size="sm" aria-label={`Connect ${provider.label}`} onClick={() => onSelect(provider.id)}>Connect</Button>} />
    )}
    {providers.length > 3 && <Button variant="ghost" className="w-full text-muted-foreground" onClick={onToggle}>
      {more ? 'Show fewer' : 'More subscriptions'}{more ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
    </Button>}</List>}
  </>
}

function ModelsStep({ state, onBack, onNext }: { state: DesktopSetupState; onBack(): void; onNext(): void }) {
  const desktop = useDesktopBridge()
  const tier = useWorkspacePlanTier(state.workspaceId)
  const canShare = state.forTeam && (tier === 'teams' || tier === 'unlimited')
  const [connections, setConnections] = useState<ByokConnectionRow[]>([])
  const [loadError, setLoadError] = useState(false)
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/v1/providers/connections', {
        headers: { [ACTIVE_WORKSPACE_HEADER]: state.workspaceId }, cache: 'no-store', signal,
      })
      if (!response.ok) throw new Error()
      setConnections(normalizeByokConnectionsPayload(await response.json()))
      setLoadError(false)
    } catch {
      if (!signal?.aborted) setLoadError(true)
    }
  }, [state.workspaceId])
  const [kind, setKind] = useState<'subscription' | 'api-key'>('subscription')
  const [requestedScope, setScope] = useState<SubscriptionScope>('personal')
  const scope = canShare ? requestedScope : 'personal'
  const [selected, setSelected] = useState<string | null>(null)
  const [availability, setAvailability] = useState<SubscriptionAvailability>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const connected = connections.filter(item => item.status === 'active' && !item.isDefault &&
    (item.scope !== 'workspace' || item.workspaceId === state.workspaceId))
  const subscription = kind === 'subscription'
  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    void subscriptionRequest<SubscriptionAvailability>(undefined, { workspaceId: state.workspaceId, signal: controller.signal })
      .then(setAvailability)
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [state.workspaceId, refresh, attempt])
  const providers = (availability?.available ? availability.providers.filter(provider => provider.enabled) : [])
    .concat(scope === 'personal' ? [OPENCODE_SUBSCRIPTION_OPTION] : [])
    .filter(provider => !connected.some(item => (item.scope ?? 'personal') === scope && item.providerId === 'subscription:' + provider.id))
  return <>
    <Heading title="Connect your AI" detail="Use a subscription you already pay for or bring an API key. You can also use Overlay’s models on a paid plan." />
    {connected.length > 0 && <List className="mt-5">{connected.map(item =>
      <Row key={item._id} title={item.displayName} detail={item.scope === 'workspace' ? state.workspaceName : 'Personal'}
        icon={<ProviderLogo provider={subscriptionLogo(item.providerId)} size={18} />} end={<Done>Connected</Done>} />
    )}</List>}
    <div className="mb-3 mt-5 flex gap-1 rounded-lg bg-(--surface-muted) p-1">
      <Button size="sm" disabled={Boolean(busy)} className="flex-1" aria-pressed={subscription} variant={subscription ? 'secondary' : 'ghost'} onClick={() => setKind('subscription')}><Link2 size={14} />Subscription</Button>
      <Button size="sm" disabled={Boolean(busy)} className="flex-1" aria-pressed={!subscription} variant={subscription ? 'ghost' : 'secondary'} onClick={() => setKind('api-key')}><KeyRound size={14} />API key</Button>
    </div>
    {loadError && <p role="alert" className="mb-3 text-xs text-destructive">Couldn’t load existing connections. <Button variant="link" onClick={() => void refresh()}>Retry</Button></p>}
    {state.forTeam && !canShare && <p className="mb-3 text-xs text-muted-foreground">These connections are personal. After activating Teams, add shared providers in Settings.</p>}
    {canShare && <label className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
      <Checkbox checked={scope === 'workspace'} onCheckedChange={checked => setScope(checked ? 'workspace' : 'personal')} />
      Share new online connections with everyone in {state.workspaceName}
    </label>}
    {subscription ? (
      <SubscriptionChoices availability={availability} error={error} providers={providers} more={more}
        onSelect={setSelected} onToggle={() => setMore(!more)}
        onRetry={() => { setError(false); setAvailability(undefined); setAttempt(value => value + 1) }} />
    ) : <>
      <List><Row icon={<KeyRound size={16} />} title="Connect through Overlay" detail={scope === 'workspace' ? state.workspaceName : 'Use across your devices'}
        end={<Button variant="outline" disabled={Boolean(busy)} size="sm" onClick={() => setSelected('api-key')}>Add provider</Button>} /></List>
      {desktop?.info.capabilities.includes('localThreads') && <>
        <p className="mt-5 text-sm font-medium">Only on this computer</p>
        <p className="mt-1 text-xs text-muted-foreground">Keys below stay in this computer’s secure storage for private threads. They aren’t shared with your workspace.</p>
        <LocalKeys busy={busy} setBusy={setBusy} />
      </>}
    </>}
    <p className="mt-3 text-xs text-muted-foreground">Manage online connections later in Settings → Providers.</p>
    <Actions onBack={onBack} next={onNext} busy={Boolean(busy)} nextLabel={connected.length || !subscription ? 'Continue' : 'Skip for now'} />
    {selected && <ConnectProviderDialog scope={scope} setup={{ provider: selected, workspaceId: state.workspaceId, workspaceName: state.workspaceName }}
      onClose={() => setSelected(null)} onConnected={() => refresh()} />}
  </>
}

const PROVIDER_LABEL: Record<LocalModelProvider, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', openrouter: 'OpenRouter' }

function LocalKeys({ busy, setBusy }: { busy: string | null; setBusy(value: string | null): void }) {
  const desktop = useDesktopBridge()
  const setupBridge = desktop?.info.capabilities.includes('localSetup') ? desktop.bridge : null
  const { keys, setKey } = useLocalModelKeys()
  const [scan, setScan] = useState<LocalSetupScan | null>(null)
  const [adding, setAdding] = useState<LocalModelProvider | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<Partial<Record<LocalModelProvider, boolean>>>({})
  useEffect(() => {
    if (!setupBridge) return
    let live = true
    void setupBridge.call('localSetup.scan', undefined).then((value) => { if (live) setScan(value) }).catch(() => undefined)
    return () => { live = false }
  }, [setupBridge])
  const has = (provider: LocalModelProvider) => Boolean(keys?.[provider] || added[provider])
  const attempt = async (provider: LocalModelProvider, work: () => Promise<unknown>) => {
    setBusy(provider); setError(null)
    try { await work(); setAdded((current) => ({ ...current, [provider]: true })); setAdding(null); setDraft('') }
    catch (failure) { setError(errorText(failure, 'That key didn’t work.')) }
    finally { setBusy(null) }
  }
  const found = scan?.shellKeys ?? []
  const others = (Object.keys(PROVIDER_LABEL) as LocalModelProvider[]).filter((provider) => !found.some((key) => key.provider === provider))
  return <>
    {found.length ? <>
      <Label>Found on this computer</Label>
      <List>{found.map((key) => <Row key={key.provider} icon={<ProviderLogo provider={key.provider} size={16} />} title={PROVIDER_LABEL[key.provider]}
        detail={has(key.provider) ? `Checked with ${PROVIDER_LABEL[key.provider]} · in your keychain` : <>Found <span className="font-mono">{key.variable}</span> in your shell · <span className="font-mono">…{key.hint}</span></>}
        end={has(key.provider) ? <Done>Added</Done> : <Button size="sm" disabled={busy !== null} onClick={() => void attempt(key.provider, () => setupBridge!.call('localSetup.useShellKey', { provider: key.provider }))}>
          {busy === key.provider ? <Loader2 size={14} className="animate-spin" /> : null}Use this key</Button>} />)}</List>
    </> : null}
    <Label optional={found.length > 0}>{found.length ? 'Add another key' : 'Add a key'}</Label>
    <List>{others.map((provider) => adding === provider
      ? <div key={provider} className="flex items-center gap-2 px-3.5 py-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-(--surface-subtle)"><ProviderLogo provider={provider} size={16} /></span>
          <Input autoFocus type="password" value={draft} placeholder={`${PROVIDER_LABEL[provider]} API key`} onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && draft.trim().length >= 8) void attempt(provider, () => setKey(provider, draft.trim())) }} />
          <Button size="sm" disabled={draft.trim().length < 8 || busy !== null} onClick={() => void attempt(provider, () => setKey(provider, draft.trim()))}>
            {busy === provider ? <Loader2 size={14} className="animate-spin" /> : null}Save</Button>
          <Button size="sm" variant="ghost" onClick={() => { setAdding(null); setDraft('') }}>Cancel</Button>
        </div>
      : <Row key={provider} icon={<ProviderLogo provider={provider} size={16} />} title={PROVIDER_LABEL[provider]}
          detail={has(provider) ? 'In your keychain' : provider === 'openrouter' ? 'Hundreds of models with one key' : undefined}
          end={has(provider) ? <Done>Added</Done> : <Button size="sm" variant="ghost" onClick={() => setAdding(provider)}><KeyRound size={14} />Add key</Button>} />)}
    </List>
    <ErrorLine error={error} />
  </>
}

function ComputerStep({ workspaceId, onBack, onNext }: { workspaceId: string; onBack(): void; onNext(): void }) {
  const computer = useThisComputer(workspaceId)
  const [error, setError] = useState<string | null>(null)
  const [keep, setKeep] = useState(true)
  const attempt = async (work: () => Promise<unknown>, fallback: string) => {
    setError(null)
    try { await work() } catch (failure) { setError(errorText(failure, fallback)) }
  }
  const status = computer.status
  const mac = useDesktopBridge()?.info.platform === 'darwin'
  const connected = Boolean(computer.environment)
  const allow = (permission: 'accessibility' | 'screen_recording') => attempt(async () => {
    await computer.bridge?.call('localComputer.requestPermission', { permission })
    await computer.refresh()
  }, 'Could not open System Settings.')
  const next = () => void attempt(async () => {
    if (connected && computer.bridge) await computer.bridge.call('localComputer.setKeepAvailable', { enabled: keep })
    onNext()
  }, 'Could not save that.')
  return <>
    <Heading title="This computer" detail="Agents can work here: read and write files in the folders you choose and run commands, asking first" />
    <List className="mt-5">
      <Row icon={<Laptop size={16} strokeWidth={1.75} />} title={computer.name ?? 'This computer'}
        detail={connected ? <><span className="mr-1.5 inline-block size-1.5 rounded-full bg-emerald-500 align-middle" />Connected to your workspace</> : 'Not connected yet'}
        end={connected ? <Done>Connected</Done> : <Button size="sm" disabled={computer.busy} onClick={() => void attempt(computer.connect, 'Couldn’t connect this computer.')}>
          {computer.busy ? <Loader2 size={14} className="animate-spin" /> : null}Connect</Button>} />
    </List>
    {connected ? <>
      <Label>Folders agents may use</Label>
      <List>
        <Row icon={<Folder size={16} strokeWidth={1.75} />} title={status?.workFolder ? folderName(status.workFolder) : 'Overlay Files'}
          detail={<span className="font-mono">{status?.workFolder?.replace(status.homeDirectory, '~')}</span>} end={<span className="text-xs text-(--muted)">Always</span>} />
        {computer.folders.map((path) => <Row key={path} icon={<Folder size={16} strokeWidth={1.75} />} title={folderName(path)}
          detail={<span className="font-mono">{status ? path.replace(status.homeDirectory, '~') : path}</span>}
          end={<Button size="sm" variant="ghost" onClick={() => void attempt(() => computer.removeFolder(path), 'Could not remove that folder.')}>Remove</Button>} />)}
        <Row icon={<FolderPlus size={16} strokeWidth={1.75} />} title="Choose a folder…" detail="Opens the system folder picker"
          end={<Button size="sm" variant="ghost" onClick={() => void attempt(computer.chooseFolder, 'Could not add that folder.')}>Choose</Button>} />
      </List>
      <Label optional>{mac ? 'Screen tools' : 'Availability'}</Label>
      <List>
        {mac ? <>
          <Row icon={<Monitor size={16} strokeWidth={1.75} />} title="Screen Recording" detail="Lets agents take screenshots"
            end={status?.permissions.screenRecording ? <Done>Allowed</Done> : <Button size="sm" variant="ghost" onClick={() => void allow('screen_recording')}>Allow</Button>} />
          <Row icon={<MousePointerClick size={16} strokeWidth={1.75} />} title="Accessibility" detail="Lets agents click and type, always asking first"
            end={status?.permissions.accessibility ? <Done>Allowed</Done> : <Button size="sm" variant="ghost" onClick={() => void allow('accessibility')}>Allow</Button>} />
        </> : null}
        <Row icon={<Laptop size={16} strokeWidth={1.75} />} title="Keep available when Overlay is closed" detail="Agents can still reach this computer while it’s awake"
          end={<Switch checked={keep} onCheckedChange={setKeep} aria-label="Keep available when Overlay is closed" />} />
      </List>
    </> : null}
    <ErrorLine error={error} />
    <Actions onBack={onBack} onSkip={onNext} next={next} />
  </>
}

type PlanChoice = 'free' | PaidPlanTier

function PlanStep({ state, onBack, onFinish }: { state: DesktopSetupState; onBack(): void; onFinish(planTier: PaidPlanTier | null, billingInitialized: boolean): Promise<void> }) {
  const local = useDesktopBridge()?.info.capabilities.includes('localThreads')
  const team = state.forTeam
  const billing = useLiveWorkspaceBilling(state.workspaceId)
  const [plan, setPlan] = useState<PlanChoice>(team ? 'teams' : 'free')
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alreadyPaid = billing?.executionAccess?.canExecute === true
  const paid = plan !== 'free' && !alreadyPaid
  const go = async () => {
    setBusy(true); setError(null)
    try { await onFinish(paid && accepted ? plan as PaidPlanTier : null, billing?.initialized === true) }
    catch (failure) { setError(errorText(failure, 'Something went wrong. Try again.')); setBusy(false) }
  }
  const feature = (text: string) => <li key={text} className="flex items-start gap-2"><Check size={14} className="mt-0.5 shrink-0 text-(--muted)" /><span>{text}</span></li>
  const card = (id: PlanChoice, title: string, price: string, unit: string, items: string[]) => (
    <Button variant="outline" aria-pressed={plan === id} disabled={busy || (team && id !== 'teams')} onClick={() => setPlan(id)}
      className={`h-auto flex-col items-stretch justify-start gap-3.5 whitespace-normal rounded-[10px] bg-(--surface-elevated) p-4 text-left font-normal ${plan === id ? 'border-(--muted-light)' : ''}`}>
      <span className="flex items-start justify-between"><span className="text-sm font-medium">{title}</span>
        <span className={`grid size-4 place-items-center rounded-full border-[1.5px] ${plan === id ? 'border-foreground' : 'border-(--muted-light)'}`}>{plan === id ? <span className="size-2 rounded-full bg-foreground" /> : null}</span></span>
      <span className="text-2xl font-semibold tracking-[-0.01em]">{price} <span className="text-[13px] font-normal text-(--muted)">{unit}</span></span>
      <ul className="flex flex-col gap-1.5 text-[13px]">{items.map(feature)}</ul>
    </Button>
  )
  return <>
    <Heading title="Pick a plan" detail={alreadyPaid ? 'This workspace already has a plan.' : team ? `${state.workspaceName.trim() || 'Your workspace'} is a team workspace, so it needs Teams.` : local ? 'Start free on this computer. Upgrade any time in Settings.' : 'Start free with your own models. Cloud computers require a paid plan.'} />
    <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-3">
      {card('free', 'Free', '$0', 'forever', ['Overlay Desktop with your own models', 'Your own ChatGPT, Claude or API key', `${FREE_PLAN_LIMIT_LABELS.storage} of storage`, `${FREE_PLAN_LIMIT_LABELS.memories} memories`, `${FREE_PLAN_LIMIT_LABELS.syncedThreads} synced threads`])}
      {card('personal', 'Personal', '$8', '/ month', ['Everything in Free', 'Your monthly amount as usage credit', 'Overlay’s models and Cloud computers', 'Gmail, Calendar, Slack, Notion and more'])}
      {card('teams', 'Teams', '$50', '/ month', ['Everything in Personal', 'Invite your team', 'A shared workspace for people and agents', 'Shared credit, no seat fee'])}
    </div>
    {paid ? <p className="mt-3 text-xs text-(--muted)">You can raise the monthly amount any time in Settings.</p> : null}
    {paid ? <label className="mt-4 flex items-start gap-2 text-xs text-(--muted)">
      <Checkbox checked={accepted} disabled={busy} onCheckedChange={(value) => setAccepted(value === true)} aria-label="Accept terms and privacy policy" />
      <span>I agree to the <a className="underline" href={LEGAL_DOCUMENTS.terms.href} target="_blank" rel="noreferrer">Terms of Service</a> and <a className="underline" href={LEGAL_DOCUMENTS.privacy.href} target="_blank" rel="noreferrer">Privacy Policy</a>.</span>
    </label> : null}
    <ErrorLine error={error} />
    <Actions onBack={onBack} next={() => void go()} busy={busy} nextDisabled={paid && !accepted} nextLabel={paid ? 'Continue to payment' : plan === 'free' ? 'Open Overlay for free' : 'Continue'} />
  </>
}
