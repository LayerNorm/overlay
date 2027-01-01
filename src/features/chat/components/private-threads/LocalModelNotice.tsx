'use client'

import type { ReactNode } from 'react'
import { ComposerNotice } from '@overlay/chat-react'
import { openConnectAi, type ConnectAiRequest } from '@/components/desktop/connect-ai'
import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import type { usePrivateModel } from '@/components/desktop/usePrivateModel'

/** In place of the message box while nothing connected can run this work on this computer, or null. */
export function localModelNotice(model: ReturnType<typeof usePrivateModel>, name: string, request: ConnectAiRequest): ReactNode {
  if (model.loading || model.resolved) return null
  return (
    <ComposerNotice
      action={{ label: 'Connect your AI', onSelect: () => openConnectAi(request) }}
      secondary={model.free ? { label: 'Choose a plan', onSelect: () => openSettings(UPGRADE_SETTINGS) } : null}
    >
      {model.free && !model.keyProblem ? 'Connect your own AI to work free on this computer.' : `${name} uses ${model.modelName}. ${model.notice}`}
    </ComposerNotice>
  )
}
