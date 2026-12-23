'use client'

import type { ReactNode } from 'react'
import { ArrowUpRight, Check, Copy, Loader2, LockKeyhole, UserRound, UsersRound } from 'lucide-react'
import { Button, Input } from '@overlay/ui/primitives'
import { ProviderLogo } from '@overlay/ui/ai'
import type { ByokConnectionRow } from '@/shared/ai/gateway/byok-model-conversion'
import { safeHttpUrl } from '@/shared/security/safe-url'
import { callbackAddress, CallbackAddressGuide, callbackProblem } from './CallbackAddressGuide'
import { subscriptionLogo, type SubscriptionScope } from './subscription-connection-client'
import type { useSubscriptionConnection } from './use-subscription-connection'

type Flow = ReturnType<typeof useSubscriptionConnection>
type Provider = NonNullable<Flow['availability']>['providers'][number]
type Authorization = NonNullable<Flow['login']>['authorization']

/** Where a new connection lands: the mode the person is adding it in (Settings → Providers follows Personal | Workspace). */
export function SubscriptionScopeNote({ scope, workspaceName }: { scope: SubscriptionScope; workspaceName?: string }) {
  return <p className="flex items-center gap-1.5 text-xs leading-relaxed text-muted-foreground">
    {scope === 'personal' ? <UserRound size={13} /> : <UsersRound size={13} />}
    {scope === 'personal'
      ? 'Only you can use this connection.'
      : `Members of ${workspaceName ? `the ${workspaceName} workspace` : 'this workspace'} can use this connection, including workspace agents and automations.`}
  </p>
}

export function SubscriptionFooter({
  flow,
  selected,
  onClose,
  onStart,
  startDisabled = false,
}: {
  flow: Flow
  selected?: Provider
  onClose(): void
  onStart(): void
  startDisabled?: boolean
}) {
  const authorization = flow.login?.authorization
  return <div className="flex justify-end gap-2">
    <Button variant="ghost" onClick={onClose}>{flow.connected ? 'Done' : 'Cancel'}</Button>
    {!flow.connected && (!authorization || flow.stopped) ? <Button variant="primary" disabled={startDisabled || flow.busy || !selected?.enabled || !flow.availability?.available} onClick={onStart}>{flow.busy ? <Loader2 size={14} className="animate-spin" /> : null}{flow.stopped ? 'Start again' : 'Continue'}</Button> : null}
  </div>
}

export function ConnectedStatePanel({ modelCount }: { modelCount: number }) {
  return <div className="space-y-3 py-4 text-center" role="status">
    <span className="mx-auto grid size-11 place-items-center rounded-full bg-(--surface-muted)"><Check size={21} /></span>
    <p className="text-sm">{modelCount} models added to your dropdown.</p>
    <p className="text-xs text-muted-foreground">Choose a model in any compatible Overlay chat or agent.</p>
  </div>
}

export function AuthorizationPanel({
  flow,
  authorization,
  providerLabel,
  copied,
  callbackUrl,
  onCopyCode,
  onCallbackUrlChange,
  onCompleteCallback,
}: {
  flow: Flow
  authorization: NonNullable<Authorization>
  providerLabel?: string
  copied: boolean
  callbackUrl: string
  onCopyCode(): void
  onCallbackUrlChange(value: string): void
  onCompleteCallback(): void
}) {
  const url = safeHttpUrl(authorization.url)
  const name = providerLabel ?? 'your provider'
  const open = url && !flow.stopped ? <Button asChild variant="secondary" className="w-full"><a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open {providerLabel ?? 'provider'}<ArrowUpRight size={14} /></a></Button> : null
  if (authorization.callbackRequired) return flow.stopped ? null : <CallbackSteps name={name} open={open} address={callbackAddress(authorization.url)}
    value={callbackUrl} busy={flow.busy} onChange={onCallbackUrlChange} onComplete={onCompleteCallback} />
  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">Sign in with your provider to connect your account.</p>
    {authorization.userCode ? <div className="flex items-center justify-between rounded-lg border border-(--border) px-4 py-3">
      <div><p className="text-xs text-muted-foreground">Enter this code</p><p className="mt-1 font-mono text-lg tracking-widest">{authorization.userCode}</p></div>
      <Button variant="ghost" size="icon-sm" aria-label={copied ? 'Code copied' : 'Copy sign-in code'} onClick={onCopyCode}>{copied ? <Check size={15} /> : <Copy size={15} />}</Button>
    </div> : null}
    {open}
    {!flow.stopped ? <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status"><Loader2 size={13} className="animate-spin" />Waiting for sign-in. This updates automatically.</p> : null}
  </div>
}

/** Claude and Devin finish on an address only the person's own browser can see, so they copy it back here. */
function CallbackSteps({ name, open, address, value, busy, onChange, onComplete }: {
  name: string
  open: ReactNode
  address: string | null
  value: string
  busy: boolean
  onChange(value: string): void
  onComplete(): void
}) {
  const problem = value.trim() ? callbackProblem(value, address) : null
  const ready = Boolean(value.trim()) && !problem && !busy
  return <ol className="space-y-5">
    <CallbackStep number={1} title={`Open ${name} and approve`}>{open}</CallbackStep>
    <CallbackStep number={2} title="Copy the address of the page you land on" detail={`The page won’t load, and that’s expected.${address ? ` Its address starts with ${address.split('/')[0]}.` : ''}`}>
      <CallbackAddressGuide address={address ?? 'localhost/callback'} />
    </CallbackStep>
    <CallbackStep number={3} title="Paste it here">
      <div className="flex gap-2">
        <Input id="subscription-callback" aria-label="Address from your browser" aria-invalid={Boolean(problem)} autoComplete="off" spellCheck={false} value={value} maxLength={8192}
          placeholder={`http://${address ?? 'localhost'}?code=…`} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && ready) onComplete() }} />
        <Button variant="primary" disabled={!ready} onClick={onComplete}>{busy ? <Loader2 size={14} className="animate-spin" /> : null}Connect</Button>
      </div>
      {problem ? <p role="alert" className="text-xs text-destructive">{problem}</p> : null}
    </CallbackStep>
  </ol>
}

function CallbackStep({ number, title, detail, children }: { number: number; title: string; detail?: string; children: ReactNode }) {
  return <li className="grid grid-cols-[20px_minmax(0,1fr)] gap-2.5">
    <span aria-hidden className="grid size-5 place-items-center rounded-full bg-(--surface-subtle) text-[11px] font-medium text-muted-foreground">{number}</span>
    <div className="space-y-2">
      <div><p className="text-sm font-medium">{title}</p>{detail ? <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p> : null}</div>
      {children}
    </div>
  </li>
}

export function ProviderChoicePanel({
  flow,
  connection,
  providerId,
  onProviderChange,
  extraProviders = [],
}: {
  flow: Flow
  connection?: ByokConnectionRow
  providerId: string
  onProviderChange(providerId: string): void
  /** API-key subscriptions that never depend on the subscription bridge. */
  extraProviders?: ReadonlyArray<Provider>
}) {
  const choices = [
    ...(flow.availability?.providers ?? []).map((provider) => ({ provider, usable: provider.enabled && Boolean(flow.availability?.available) })),
    ...(connection ? [] : extraProviders.map((provider) => ({ provider, usable: provider.enabled }))),
  ]
  return <>
    {!flow.availability && !flow.error ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin" />Loading providers...</p> : null}
    {flow.availability && !flow.availability.available ? <p className="rounded-lg bg-(--surface-muted) p-3 text-xs text-muted-foreground">{flow.availability.reason ?? 'Subscription connections are not configured on this deployment. You can still connect an API key.'}</p> : null}
    <div className="space-y-1.5" aria-label="Subscription providers">
      {choices.filter(({ provider }) => !connection || provider.id === providerId).map(({ provider, usable }) => <Button key={provider.id} variant={providerId === provider.id ? 'secondary' : 'ghost'} className="h-auto min-h-14 w-full justify-start gap-3 px-3 py-2.5 text-left" disabled={flow.busy || flow.selectionLocked || !usable} aria-pressed={providerId === provider.id} onClick={() => onProviderChange(provider.id)}>
        <ProviderLogo provider={subscriptionLogo(provider.id)} size={21} />
        <span className="min-w-0 flex-1"><span className="block text-sm">{provider.label}</span><span className="block text-xs font-normal text-muted-foreground">{provider.description}</span></span>
        {providerId === provider.id ? <Check size={15} /> : null}
      </Button>)}
    </div>
  </>
}

export function SubscriptionPrivacyNote() {
  return <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"><LockKeyhole size={13} className="mt-0.5 shrink-0" />Provider limits apply. Overlay will not switch to paid inference if this connection becomes unavailable.</p>
}
