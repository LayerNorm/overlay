'use client'

import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { Button, DialogFrame } from '@overlay/ui/primitives'
import type { ByokConnectionRow } from '@/shared/ai/gateway/byok-model-conversion'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'
import type { SubscriptionScope } from './subscription-connection-client'
import { ProviderDialog } from './ProviderDialog'
import {
  AuthorizationPanel,
  ConnectedStatePanel,
  ProviderChoicePanel,
  SubscriptionFooter,
  SubscriptionPrivacyNote,
  SubscriptionScopeNote,
} from './SubscriptionDialogPanels'
import { useSubscriptionConnection } from './use-subscription-connection'
import { OPENCODE_SUBSCRIPTION_ID, OPENCODE_SUBSCRIPTION_OPTION, OpenCodeFooter, OpenCodeKeyPanel, useOpenCodeConnection } from './OpenCodeSubscriptionPanel'

const EXTRA_SUBSCRIPTION_PROVIDERS = [OPENCODE_SUBSCRIPTION_OPTION]

/** `scope` is where a new connection lands: the mode the person is in (Personal, or the Workspace everyone uses). */
type Props = { setup?: { provider: string; workspaceId: string; workspaceName: string }; connection?: ByokConnectionRow; scope: SubscriptionScope; onClose(): void; onConnected(): Promise<void> | void }

export function ConnectProviderDialog(props: Props) {
  const workspace = useOptionalWorkspace()
  const workspaceReady = !workspace || (workspace.status === 'ready' && !workspace.switchingWorkspaceId)
  const [kind, setKind] = useState<'subscription' | 'api-key'>('subscription')
  const [busy, setBusy] = useState(false)
  const target = props.setup?.workspaceId ?? workspace?.activeWorkspaceId ?? undefined
  const tabs = props.setup ? <SubscriptionScopeNote scope={props.scope} workspaceName={props.setup.workspaceName} /> : <div className="space-y-2"><div className="flex gap-1 rounded-lg bg-(--surface-muted) p-1" aria-label="Connection type">
    <Button variant={kind === 'subscription' ? 'secondary' : 'ghost'} size="sm" className="flex-1" aria-pressed={kind === 'subscription'} disabled={busy} onClick={() => setKind('subscription')}>Subscription</Button>
    <Button variant={kind === 'api-key' ? 'secondary' : 'ghost'} size="sm" className="flex-1" aria-pressed={kind === 'api-key'} disabled={busy} onClick={() => setKind('api-key')}><KeyRound size={13} />API key</Button>
  </div><SubscriptionScopeNote scope={props.connection?.scope ?? props.scope} workspaceName={workspace?.activeWorkspace?.name} /></div>
  if ((props.setup?.provider === 'api-key' || kind === 'api-key') && !props.connection) return <ProviderDialog state={{ mode: 'add', scope: props.scope, workspaceId: props.setup?.workspaceId }} busy={busy} onBusyChange={setBusy} onClose={props.onClose} onSaved={() => { void props.onConnected(); props.onClose() }} intro={tabs} />
  return <SubscriptionDialog key={`${props.connection?._id ?? 'new'}:${workspace?.activeWorkspaceId ?? 'personal'}`} {...props} workspaceId={target} workspaceReady={workspaceReady} tabs={props.connection ? null : tabs} />
}

function SubscriptionDialog({ setup, connection, scope: modeScope, onClose, onConnected, tabs, workspaceId, workspaceReady }: Props & { tabs: React.ReactNode; workspaceId?: string; workspaceReady: boolean; workspaceName?: string }) {
  const scope: SubscriptionScope = connection?.scope ?? modeScope
  const flow = useSubscriptionConnection({ connection, scope, workspaceId, onConnected, onClose })
  const [providerId, setProviderId] = useState(setup?.provider ?? connection?.providerId.replace(/^subscription:/, '') ?? '')
  const [copied, setCopied] = useState(false)
  const [callbackUrl, setCallbackUrl] = useState('')
  const openCode = useOpenCodeConnection(onConnected)
  const isOpenCode = !connection && providerId === OPENCODE_SUBSCRIPTION_ID
  const selected = flow.availability?.providers.find((provider) => provider.id === providerId)
  const setupProvider = isOpenCode ? OPENCODE_SUBSCRIPTION_OPTION : selected
  const authorization = flow.login?.authorization
  const copyCode = () => {
    if (!authorization?.userCode) return
    void navigator.clipboard.writeText(authorization.userCode).then(() => setCopied(true), () => setCopied(false))
  }
  const { connectedName, connectedModelCount, error, title, showTabs } = subscriptionDialogView({ flow, openCode, isOpenCode, selectedLabel: selected?.label, setupLabel: setup && setupProvider?.label, connection })
  return <DialogFrame
    open
    title={title}
    className="w-[min(480px,92vw)] max-h-[calc(100dvh-2rem)] overflow-y-auto"
    onOpenChange={(open) => { if (!open) flow.close() }}
    footer={isOpenCode ? <OpenCodeFooter openCode={openCode} onClose={flow.close} /> : <SubscriptionFooter
      flow={flow}
      selected={selected}
      onClose={flow.close}
      onStart={() => { setCopied(false); void flow.start(providerId) }}
      startDisabled={!workspaceReady}
    />}
  >
    <div className="mt-4 space-y-4">
      {showTabs ? tabs : null}
      {connectedName ? <ConnectedStatePanel modelCount={connectedModelCount} /> : authorization
        ? <AuthorizationPanel
          flow={flow}
          authorization={authorization}
          providerLabel={selected?.label}
          copied={copied}
          callbackUrl={callbackUrl}
          onCopyCode={copyCode}
          onCallbackUrlChange={setCallbackUrl}
          onCompleteCallback={() => {
            void flow.completeCallback(callbackUrl).then(() => setCallbackUrl(''))
          }}
        />
        : <>
          {setup ? <p role="status" className="text-sm">{setupProvider
            ? setupProvider.description
            : flow.availability ? 'Subscription sign-in is unavailable.' : 'Checking availability…'}</p> : <ProviderChoicePanel
          flow={flow}
          connection={connection}
          providerId={providerId}
          onProviderChange={(next) => { if (!openCode.busy) setProviderId(next) }}
          extraProviders={EXTRA_SUBSCRIPTION_PROVIDERS}
        />}
          {isOpenCode ? <OpenCodeKeyPanel openCode={openCode} /> : null}</>}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      <SubscriptionPrivacyNote />
    </div>
  </DialogFrame>
}

function subscriptionDialogView({ flow, openCode, isOpenCode, selectedLabel, setupLabel, connection }: {
  flow: ReturnType<typeof useSubscriptionConnection>
  openCode: ReturnType<typeof useOpenCodeConnection>
  isOpenCode: boolean
  selectedLabel?: string
  /** The one provider this dialog was opened for, chosen before it opened. */
  setupLabel?: string
  connection?: ByokConnectionRow
}) {
  const connected = isOpenCode ? openCode.connected : flow.connected
  const authorization = flow.login?.authorization
  const title = connected
    ? `${connected.displayName} connected`
    : authorization
      ? `Connect ${selectedLabel ?? connection?.displayName ?? 'provider'}`
      : connection ? `Reconnect ${connection.displayName}` : setupLabel ? `Connect ${setupLabel}` : 'Add provider'
  const idle = !authorization && !flow.busy && !flow.selectionLocked && !openCode.busy && !openCode.connected
  return {
    connectedName: connected?.displayName,
    connectedModelCount: connected?.enabledModelIds.length ?? 0,
    error: isOpenCode ? openCode.error : flow.error,
    title,
    showTabs: idle,
  }
}
