'use client'

import { Cloud, Plus, Sparkles } from 'lucide-react'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { openConnectAi, type ConnectAiRequest } from '@/components/desktop/connect-ai'
import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import { ComposerMenu, ComposerMenuChip, ComposerMenuRow } from '../ComposerMenus'
import { useOwnModels } from '@/components/desktop/usePrivateModel'

/** Picks the model of a chat or automation on this computer, from the AI the person connected. */
export function OwnModelMenu({ bridge, workspaceId, modelId, request }: {
  bridge: DesktopBridge
  workspaceId: string
  modelId: string
  request: ConnectAiRequest & { onModel(modelId: string): void }
}) {
  const { models, free, nameOf, runs } = useOwnModels(bridge, workspaceId)
  return (
    <ComposerMenu align="end" width="w-72" trigger={<ComposerMenuChip Icon={Sparkles} label={nameOf(modelId)} name="Model" />}>
      <div className="max-h-64 overflow-y-auto">
        {models.map((model) => (
          <ComposerMenuRow key={model.id} Icon={Sparkles} label={model.name} note={model.included ? 'Included' : 'Your key'}
            selected={model.id === runs(modelId)} onSelect={() => request.onModel(model.id)} />
        ))}
      </div>
      <ComposerMenuRow Icon={Plus} label={models.length ? 'Connect another AI' : 'Connect your AI'} onSelect={() => openConnectAi(request)} />
      {free ? <ComposerMenuRow Icon={Cloud} label="Overlay’s models" note="Needs a paid plan" onSelect={() => openSettings(UPGRADE_SETTINGS)} /> : null}
    </ComposerMenu>
  )
}
