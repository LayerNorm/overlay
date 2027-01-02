'use client'

import { useState } from 'react'
import { useLocalChatModel } from '@/components/desktop/local-chat-model'
import { useLocalModelKeys, useLocalThreadsBridge } from '@/components/desktop/useLocalThreads'
import { useNewWorkPlace } from '@/components/desktop/useNewAgentThread'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { usePanelScope } from '@/hooks/use-panel-scope'
import { newItemScope } from '@/shared/workspaces/panel-scope'
import { NewWorkPlaceMenu } from '../NewWorkPlaceMenu'
import { localModelNotice } from './LocalModelNotice'
import { OwnModelMenu } from './OwnModelMenu'
import { usePrivateModel } from '@/components/desktop/usePrivateModel'

/** Where a new automation will run: this computer, which Free starts with in the desktop app, or the cloud. */
export function useNewAutomationPlace(cloudModelId: string) {
  const { activeWorkspaceId } = useWorkspace()
  const bridge = useLocalThreadsBridge()
  const thisComputer = useThisComputer(activeWorkspaceId)
  const defaultPlace = useNewWorkPlace(activeWorkspaceId)
  const overlayAgent = useAgentDirectory().agents?.find((agent) => agent.isDefault)
  const [localModelId, chooseModel] = useLocalChatModel(activeWorkspaceId ?? '')
  const [chosen, setChosen] = useState<'computer' | 'cloud' | null>(null)
  // A workspace automation is shared, and a computer is one person's.
  const shared = newItemScope(usePanelScope()) === 'workspace'
  const available = Boolean(bridge && thisComputer.bridge) && !shared
  const modelId = localModelId ?? overlayAgent?.modelId ?? cloudModelId
  return {
    available,
    computer: available && (chosen ?? defaultPlace) === 'computer'
      ? { modelId, environmentId: async () => thisComputer.environmentId ?? (await thisComputer.connect()).id } : null,
    choose: setChosen,
    chooseModel,
    bridge,
    workspaceId: activeWorkspaceId ?? '',
  }
}

/** What the message box of a new automation shows for its place, and for its model on this computer. */
export function useNewAutomationBox(place: ReturnType<typeof useNewAutomationPlace>, agent: { id: string; name: string; modelId: string } | null) {
  const { available, bridge, computer, choose, chooseModel, workspaceId } = place
  const { keys } = useLocalModelKeys()
  const modelId = computer?.modelId ?? ''
  // An agent automation runs on the agent's own model.
  const model = usePrivateModel(bridge, keys, agent?.modelId ?? modelId, workspaceId)
  return {
    onThisComputer: available ? () => choose('computer') : undefined,
    placeMenu: available ? <NewWorkPlaceMenu place={computer ? 'computer' : 'cloud'} onPlace={choose} /> : null,
    local: computer && bridge ? {
      modelControl: agent ? null : <OwnModelMenu bridge={bridge} workspaceId={workspaceId} modelId={modelId} request={{ onModel: chooseModel }} />,
      blocked: localModelNotice(model, agent?.name ?? 'This automation', agent ? { agentId: agent.id } : { onModel: chooseModel }),
      isSendBlocked: !model.resolved,
    } : null,
  }
}
