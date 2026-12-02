'use client'

import { useCallback, useState } from 'react'
import { useOverlayCapabilities } from '@/components/providers/CapabilitiesProvider'
import { useAgentEditorController } from './AgentEditorPage'
import { useAgentSidebarComputer } from './use-agent-sidebar-computer'

type ComputerControl = { ticketUrl: string; computerName: string; computerId: string }

export function useAgentConversationComputer({
  activeWorkspaceId, agentId, threadId, computerVisible, onClose, onArchived,
}: {
  activeWorkspaceId: string | null
  agentId: string | null
  /** A synced or private thread; it only keeps control of the computer to the thread it was taken in. */
  threadId: string | null
  /** The thread panel is open on its Computer tab, so the live screen should connect. */
  computerVisible: boolean
  onClose(): void
  onArchived(): void
}) {
  const { capabilities } = useOverlayCapabilities()
  const [controlState, setControlState] = useState<{
    threadId: string | null
    control: ComputerControl | null
  }>({ threadId: null, control: null })
  const sidebarEditor = useAgentEditorController({
    mode: 'edit', agentId: agentId ?? undefined, presentation: 'panel',
    keepOpenOnSave: true, onClose, onArchived,
  })
  const computerAccess = useAgentSidebarComputer({
    activeWorkspaceId,
    agentId: agentId ?? '',
    enabled: capabilities.computers === true && Boolean(agentId),
    visible: computerVisible
      || (controlState.threadId === threadId && Boolean(controlState.control)),
    currentUserId: sidebarEditor.computer.currentUserId,
    state: sidebarEditor.computer,
  })
  const computerControl = controlState.threadId === threadId
    && Boolean(computerAccess.currentUserId)
    && controlState.control?.computerId === computerAccess.computer?.id
    && computerAccess.computer?.controlledByUserId === computerAccess.currentUserId
    ? controlState.control : null
  const updateComputerControl = useCallback((control: ComputerControl | null) => {
    setControlState({ threadId, control })
  }, [threadId])
  return { sidebarEditor, computerAccess, computerControl, updateComputerControl }
}
