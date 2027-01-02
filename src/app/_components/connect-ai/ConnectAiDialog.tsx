'use client'

import { useEffect, useEffectEvent, useState } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'
import { ProviderLogo } from '@overlay/ui/ai'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, toast } from '@overlay/ui/primitives'
import { SettingsChoice, SettingsGroup, SettingsRow } from '@/components/layout/SettingsList'
import type { ConnectAiRequest } from '@/components/desktop/connect-ai'
import { useLocalChatModel } from '@/components/desktop/local-chat-model'
import { useLocalModelKeys, useLocalThreadsBridge } from '@/components/desktop/useLocalThreads'
import { useByokModels } from '@/components/providers/useByokModels'
import { useGatewayModelCatalog } from '@/components/providers/useGatewayModelCatalog'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { ConnectProviderDialog } from '@/features/settings/components/ConnectProviderDialog'
import { subscriptionLogo } from '@/features/settings/components/subscription-connection-client'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { useWorkspacePlanTier } from '@/hooks/use-workspace-scope'
import { agentsToSwitch, modelsForKeys, providerOfKey } from '@/shared/agents/connected-ai'
import { PRIVATE_MODEL_PROVIDERS, PRIVATE_PROVIDER_NAMES, type PrivateModelProvider } from '@/shared/agents/private-threads'
import { byokConnectionsToChatModels, type ByokConnectionRow } from '@/shared/ai/gateway/byok-model-conversion'
import { getModelsByIntelligence } from '@/shared/ai/gateway/model-data'
import { suggestedModel } from '@/shared/ai/gateway/model-suggestions'
import type { ChatModel } from '@/shared/ai/gateway/model-types'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { isSoloWorkspace } from '@/shared/workspaces/solo-workspace'

const PLANS = [{ id: 'codex', label: 'ChatGPT' }, { id: 'claude', label: 'Claude' }] as const

/** Moves what the dialog was opened for, and on Free the agents that couldn't run, to the AI just connected. */
function useSwitchModels(request: ConnectAiRequest, workspaceId: string, hasKeys: boolean) {
  const { agents } = useAgentDirectory()
  const free = useWorkspacePlanTier(workspaceId) === 'free'
  const [, chooseHere] = useLocalChatModel(workspaceId)
  return async (models: readonly ChatModel[]) => {
    const best = suggestedModel(models, 'general')
    if (!best) throw new Error('None of its models can be used here. Choose another AI.')
    // On Free this is also what runs everything here that is still on one of Overlay's models.
    if (free) chooseHere(best.id)
    request.onModel?.(best.id)
    // With a key here, Overlay's catalog models may already run on it, so those agents keep their choice.
    const changes = agentsToSwitch(agents ?? [], models, { agentId: request.agentId, others: free && !hasKeys })
    const saves = changes.map(({ id, modelId }) => overlayAppClient.agents.update(workspaceId, id, { modelId }))
    // A workspace agent can't be saved on one person's AI. On Free it runs on it here all the same.
    await (free ? Promise.allSettled(saves) : Promise.all(saves))
  }
}

/**
 * "Connect your AI": what runs agents, chats and automations on this computer without a plan. Plans sign in the same
 * way as in Settings; a key stays in this computer's keychain.
 */
export function ConnectAiDialog({ request, onClose }: { request: ConnectAiRequest; onClose(): void }) {
  const { activeWorkspace } = useWorkspace()
  return activeWorkspace
    ? <ConnectAi key={activeWorkspace.id} request={request} workspaceId={activeWorkspace.id} workspaceName={activeWorkspace.name}
        solo={isSoloWorkspace(activeWorkspace)} onClose={onClose} />
    : null
}

function ConnectAi({ request, workspaceId, workspaceName, solo, onClose }: {
  request: ConnectAiRequest
  workspaceId: string
  workspaceName: string
  solo: boolean
  onClose(): void
}) {
  const { connections, refresh } = useByokModels()
  const { keys } = useLocalModelKeys()
  const free = useWorkspacePlanTier(workspaceId) === 'free'
  const switchModels = useSwitchModels(request, workspaceId, Boolean(keys && PRIVATE_MODEL_PROVIDERS.some((provider) => keys[provider])))
  const [step, setStep] = useState<'choose' | 'key'>('choose')
  const [connecting, setConnecting] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const active = (provider: string) => connections.find((item) => item.providerId === `subscription:${provider}` && item.status === 'active')
  // On Free with other people in the workspace, a plan can't run threads here; a key on this computer can.
  const plans = free && !solo ? [] : PLANS

  const finish = async (models: readonly ChatModel[], name: string) => {
    setBusy(true)
    try {
      await switchModels(models)
      toast.success(`Using ${name}`)
      setDone(true)
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not switch the model.')
      return false
    } finally {
      setBusy(false)
    }
  }
  const use = (connection: ByokConnectionRow) => finish(byokConnectionsToChatModels([connection]), connection.displayName)

  // The connection arrives live once the sign-in finishes, under the sign-in dialog that is still open.
  const arrived = connecting ? active(connecting) : undefined
  const onArrived = useEffectEvent((connection: ByokConnectionRow) => { void use(connection) })
  useEffect(() => { if (arrived) onArrived(arrived) }, [arrived?._id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (connecting) {
    return <ConnectProviderDialog scope="personal" setup={{ provider: connecting, workspaceId, workspaceName }} onConnected={refresh}
      onClose={() => { setConnecting(null); if (done) onClose() }} />
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        {step === 'key' ? (
          <KeyStep onBack={() => setStep('choose')} onSaved={async (models, name) => { if (await finish(models, name)) onClose() }} />
        ) : (
          <>
            <DialogHeader className="flex-col items-start gap-1 pr-6">
              <DialogTitle>Connect your AI</DialogTitle>
              <DialogDescription>Use one you already pay for. Agents, chats and automations on this computer will all use it.</DialogDescription>
            </DialogHeader>
            <SettingsGroup>
              {plans.map(({ id, label }) => {
                const connection = active(id)
                return (
                  <SettingsRow key={id} leading={<ProviderLogo provider={subscriptionLogo(id)} size={17} />} label={label} chevron disabled={busy}
                    hint={connection ? 'Connected' : 'Sign in with your subscription'}
                    onClick={() => { if (connection) void use(connection).then((ok) => { if (ok) onClose() }); else setConnecting(id) }} />
                )
              })}
              <SettingsRow icon={KeyRound} label="API key" hint="Saved on this computer" chevron disabled={busy} onClick={() => setStep('key')} />
            </SettingsGroup>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function KeyStep({ onBack, onSaved }: { onBack(): void; onSaved(models: readonly ChatModel[], name: string): Promise<void> }) {
  const bridge = useLocalThreadsBridge()
  const { keys, setKey } = useLocalModelKeys()
  useGatewayModelCatalog({ enabled: true })
  const [provider, setProvider] = useState<PrivateModelProvider>('anthropic')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saved = Boolean(keys?.[provider])
  const save = async () => {
    if (!bridge || busy || !(value.trim() || saved)) return
    setBusy(true)
    setError('')
    try {
      if (value.trim()) await setKey(provider, value.trim())
      const { models } = await bridge.call('localThreads.models', { provider })
      await onSaved(modelsForKeys(getModelsByIntelligence(), [{ provider, models }]), `your ${PRIVATE_PROVIDER_NAMES[provider]} key`)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this key.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(event) => { event.preventDefault(); void save() }} className="contents">
      <DialogHeader className="flex-col items-start gap-1 pr-6">
        <DialogTitle>Add an API key</DialogTitle>
        <DialogDescription>It stays in this computer’s keychain and goes only to its provider.</DialogDescription>
      </DialogHeader>
      <SettingsGroup role="radiogroup" aria-label="Provider">
        {PRIVATE_MODEL_PROVIDERS.map((id) => (
          <SettingsChoice key={id} leading={<ProviderLogo provider={id} size={17} />} label={PRIVATE_PROVIDER_NAMES[id]}
            hint={keys?.[id] ? 'Key saved on this computer' : undefined} selected={id === provider} disabled={busy} onClick={() => setProvider(id)} />
        ))}
      </SettingsGroup>
      <Input type="password" autoComplete="off" spellCheck={false} autoFocus aria-label={`${PRIVATE_PROVIDER_NAMES[provider]} API key`}
        placeholder={saved ? 'Leave empty to use the saved key' : `${PRIVATE_PROVIDER_NAMES[provider]} API key`} value={value} disabled={busy}
        onChange={(event) => { setValue(event.target.value); setProvider(providerOfKey(event.target.value) ?? provider) }} />
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
      <DialogFooter className="sm:justify-between">
        <Button type="button" variant="ghost" disabled={busy} onClick={onBack}>Back</Button>
        <Button type="submit" variant="primary" disabled={busy || !(value.trim() || saved)}>
          {busy ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}{value.trim() || !saved ? 'Save key' : 'Use this key'}
        </Button>
      </DialogFooter>
    </form>
  )
}
