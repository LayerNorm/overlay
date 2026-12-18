'use client'

import type { WorkspaceAgentDirectoryItem } from '@overlay/workspace-contracts'
import { useCallback, useEffect, useState } from 'react'
import { useNewAgentThread, useRememberThreadPlace } from '@/components/desktop/useNewAgentThread'
import { toast } from '@overlay/ui/primitives'
import { useNewThreadShortcut } from '@/hooks/use-agent-shortcuts'
import { NEW_AGENT_EVENT } from '@/shared/workspace/sidebar-events'
import type { PanelScope } from '@/shared/workspaces/panel-scope'

export function useAgentCreation(workspaceId: string | null, setError: (value: null) => void, setEditorMode: (value: null) => void) {
  const [createOpen, setCreateOpen] = useState(false)

  // "New agent" opens the creation dialog; nothing is created until the
  // person confirms.
  const openCreate = useCallback(() => {
    setError(null)
    setEditorMode(null)
    setCreateOpen(true)
  }, [setError, setEditorMode])

  useEffect(() => {
    const onNewAgent = (event: Event) => {
      event.preventDefault()
      openCreate()
    }
    window.addEventListener(NEW_AGENT_EVENT, onNewAgent)
    return () => window.removeEventListener(NEW_AGENT_EVENT, onNewAgent)
  }, [openCreate])

  return { createOpen, setCreateOpen, openCreate, autoOpenWorkspaceId: createOpen ? null : workspaceId }
}

export function useAgentThreadCreation(activeWorkspaceId: string | null, agent: WorkspaceAgentDirectoryItem | null, scope: PanelScope, threadId: string | null) {
  useRememberThreadPlace(activeWorkspaceId, agent && !agent.archivedAt ? threadId : null)
  const createThread = useNewAgentThread(activeWorkspaceId)
  useNewThreadShortcut({
    agentId: agent?.id ?? null,
    scope,
    create: async () => {
      if (!activeWorkspaceId || !agent) throw new Error('Missing active agent')
      return createThread(agent)
    },
    onError: () => toast.error('Could not start a thread. Check your connection and try again.'),
  })
}
