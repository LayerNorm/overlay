'use client'

import { useMemo, useState } from 'react'
import { KeyRound, Loader2, Plus } from 'lucide-react'
import { ModelProviderLogo } from '@overlay/chat-react'
import { ProviderLogo } from '@overlay/ui/ai'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, toast } from '@overlay/ui/primitives'
import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { useAppSettings } from '@/components/providers/AppSettingsProvider'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { useByokModels } from '@/components/providers/useByokModels'
import { useGatewayModelCatalog } from '@/components/providers/useGatewayModelCatalog'
import { useWorkspaceTextModelAccess } from '@/components/providers/useWorkspaceTextModelAccess'
import { SettingsChoice, SettingsGroup, SettingsRow } from '@/components/layout/SettingsList'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { ConnectProviderDialog } from '@/features/settings/components/ConnectProviderDialog'
import { subscriptionLogo } from '@/features/settings/components/subscription-connection-client'
import { useProviderOptions } from '@/features/settings/components/use-provider-options'
import { useAgent } from '@/hooks/use-agent-directory'
import { replacementModels } from '@/shared/agents/agent-needs-model'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { byokModelId, modelsForAgentVisibility, parseByokModelId } from '@/shared/ai/gateway/byok-model-conversion'
import { getModelsByIntelligence, MODEL_RECOMMENDATIONS } from '@/shared/ai/gateway/model-data'
import type { AgentModelChoice } from '@/features/agents/lib/agent-model-choice'

/** Every model the workspace can use, and what the agent's current one is called. */
function useWorkspaceModels(workspaceId: string, currentModelId: string) {
  const { capabilities } = useOverlayCapabilities()
  const { settings } = useAppSettings()
  const { revision } = useGatewayModelCatalog({ enabled: true })
  const access = useWorkspaceTextModelAccess({
    activeWorkspaceId: workspaceId, billingEnabled: capabilities.billing === true, catalogRevision: revision,
    onlyAllowZdrModels: settings.onlyAllowZdrModels,
  })
  return useMemo(() => {
    void revision
    const models = modelsForAgentVisibility(access.pickerTextModels, 'workspace').filter((model) => !model.subscription?.unavailable)
    return { models, currentName: getModelsByIntelligence().find((model) => model.id === currentModelId)?.name ?? null }
  }, [access.pickerTextModels, currentModelId, revision])
}

/**
 * After an agent moves to the workspace on its owner's own plan or key, asks what it should run on there: a model the
 * workspace has, or a provider added for everyone. Closing it leaves the agent waiting, and its thread and settings
 * offer the choice again.
 */
export function AgentModelChoiceDialog({ choice, onClose }: { choice: AgentModelChoice; onClose(): void }) {
  const { activeWorkspace } = useWorkspace()
  const agent = useAgent(choice.agentId)
  if (!agent || !activeWorkspace) return null
  return <ModelChoice key={agent.id} agent={agent} moved={choice.moved} workspaceId={activeWorkspace.id} workspaceName={activeWorkspace.name} onClose={onClose} />
}

function ModelChoice({ agent, moved, workspaceId, workspaceName, onClose }: {
  agent: WorkspaceAgentDirectoryItem
  moved: boolean
  workspaceId: string
  workspaceName: string
  onClose(): void
}) {
  // What the agent was running on when this opened; the choice below replaces it.
  const [original] = useState(agent.modelId)
  const { connections, refresh } = useByokModels()
  const { models, currentName } = useWorkspaceModels(workspaceId, original)
  const [step, setStep] = useState<'model' | 'provider'>('model')
  const [connecting, setConnecting] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const parsed = parseByokModelId(original)
  const source = connections.find((connection) => connection._id === parsed?.connectionId)
  const sourceName = source ? `your own ${source.displayName} ${source.providerId.startsWith('subscription:') ? 'plan' : 'key'}` : 'someone’s own plan or key'
  const modelName = currentName ?? 'Its model'
  const workspaceConnections = connections.filter((connection) => connection.scope === 'workspace' && connection.status === 'active')
  const suggested = replacementModels(models, currentName, MODEL_RECOMMENDATIONS.text)
  const shown = all ? [...new Set([...suggested, ...models])] : suggested
  const selected = models.find((model) => model.id === picked) ?? shown[0]
  // A provider added for the workspace that has the agent's own model lets it keep it.
  const kept = parsed ? workspaceConnections.find((connection) => connection.enabledModelIds.includes(parsed.rawModelId)) : undefined

  async function use(modelId: string, name: string) {
    setSaving(true)
    try {
      await overlayAppClient.agents.update(workspaceId, agent.id, { modelId })
      toast.success(`${agent.name} now uses ${name}`)
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not switch the model.')
      setSaving(false)
    }
  }

  if (connecting) {
    return <ConnectProviderDialog scope="workspace" setup={{ provider: connecting, workspaceId, workspaceName }} onConnected={refresh}
      onClose={() => { setConnecting(null); setPicked(null) }} />
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        {step === 'model' ? (
          <>
            <DialogHeader className="flex-col items-start gap-1 pr-6">
              <DialogTitle>{modelName} isn’t set up in {workspaceName}</DialogTitle>
              <DialogDescription>
                {moved ? `${agent.name} moved. It was running on ${sourceName}` : `${agent.name} was running on ${sourceName}`}, which the workspace can’t
                use. Switch to a model {workspaceName} has, or add a provider.
              </DialogDescription>
            </DialogHeader>
            <SettingsGroup aria-label="Model">
              {shown.map((model) => (
                <SettingsChoice key={model.id} leading={<ModelProviderLogo model={model} size={16} />} label={model.name}
                  hint={model.connectionName ?? (model.name === currentName ? 'Same model, through Overlay' : undefined)}
                  selected={model.id === selected?.id} disabled={saving} onClick={() => setPicked(model.id)} />
              ))}
              {!all && models.length > suggested.length ? <SettingsRow label="More models" chevron onClick={() => setAll(true)} /> : null}
            </SettingsGroup>
            <DialogFooter className="sm:justify-between">
              <Button type="button" variant="ghost" disabled={saving} onClick={() => setStep('provider')}><Plus size={16} aria-hidden />Add a provider</Button>
              <Button type="button" variant="primary" disabled={saving || !selected} onClick={() => { if (selected) void use(selected.id, selected.name) }}>
                {saving ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}Switch model
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader className="flex-col items-start gap-1 pr-6">
              <DialogTitle>Add a provider to {workspaceName}</DialogTitle>
              <DialogDescription>
                Everyone in the workspace can use it.{currentName ? ` ${agent.name} keeps ${currentName} if the provider has it.` : ''}
              </DialogDescription>
            </DialogHeader>
            <ProviderList workspaceId={workspaceId} connected={workspaceConnections} onConnect={setConnecting} />
            <DialogFooter className="sm:justify-between">
              <Button type="button" variant="ghost" disabled={saving} onClick={() => setStep('model')}>Back</Button>
              {kept && parsed ? (
                <Button type="button" variant="primary" disabled={saving} onClick={() => void use(byokModelId(kept._id, parsed.rawModelId), currentName ?? parsed.rawModelId)}>
                  {saving ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}Keep {currentName ?? 'its model'}
                </Button>
              ) : null}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ProviderList({ workspaceId, connected, onConnect }: {
  workspaceId: string
  connected: ReturnType<typeof useByokModels>['connections']
  onConnect(provider: string): void
}) {
  const { options, checking, unavailable, retry } = useProviderOptions(workspaceId, connected)
  return (
    <SettingsGroup note={unavailable ? (
      <>Signing in with a plan isn’t available right now. You can add an API key instead. <Button variant="link" size="xs" type="button" onClick={retry}>Try again</Button></>
    ) : undefined}>
      {connected.filter((connection) => !connection.isDefault).map((connection) => (
        <SettingsRow key={connection._id} leading={<ProviderLogo provider={subscriptionLogo(connection.providerId)} size={16} />} label={connection.displayName} value="Connected" />
      ))}
      {checking ? <SettingsRow leading={<Loader2 size={15} className="animate-spin motion-reduce:animate-none" aria-hidden />} label="Checking which plans you can connect" /> : options.map((provider) => (
        <SettingsRow key={provider.id} leading={<ProviderLogo provider={subscriptionLogo(provider.id)} size={16} />} label={provider.label}
          trailing={<Button variant="secondary" size="sm" type="button" aria-label={`Connect ${provider.label}`} onClick={() => onConnect(provider.id)}>Connect</Button>} />
      ))}
      <SettingsRow icon={KeyRound} label="API key" hint="OpenRouter, Vercel AI Gateway, Groq and more"
        trailing={<Button variant="secondary" size="sm" type="button" onClick={() => onConnect('api-key')}>Add key</Button>} />
    </SettingsGroup>
  )
}
