'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useMutation } from 'convex/react'
import { toast } from '@overlay/ui/primitives'
import { useNewThreadShortcut } from '@/hooks/use-agent-shortcuts'
import { NEW_AGENT_EVENT } from '@/shared/workspace/sidebar-events'
import type { PanelScope } from '@/shared/workspaces/panel-scope'
import { api } from '../../../../convex/_generated/api'
import { replaceThreadAddress } from './AgentConversationWorkspace.lazy'

export function useAgentCreation(workspaceId: string | null, setError: (value: null) => void, setEditorMode: (value: null) => void) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const createRequested = searchParams?.get('createAgent') === '1'
  const [dialogOpen, setDialogOpen] = useState(false)
  // Keep the request in the URL through workspace and agent remounts.
  const createOpen = createRequested || dialogOpen
  const setCreateOpen = useCallback((open: boolean) => {
    setDialogOpen(open)
    if (open || !createRequested) return
    const url = new URL(window.location.href)
    url.searchParams.delete('createAgent')
    replaceThreadAddress(router, url.href)
  }, [createRequested, router])

  // "New agent" opens the creation dialog; nothing is created until the
  // person confirms.
  const openCreate = useCallback(() => {
    setError(null)
    setEditorMode(null)
    setDialogOpen(true)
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

export function useAgentThreadCreation(activeWorkspaceId: string | null, agent: { id: string } | null, scope: PanelScope) {
  const createThread = useMutation(api.agents.threads.create)
  useNewThreadShortcut({
    agentId: agent?.id ?? null,
    scope,
    create: async () => {
      if (!activeWorkspaceId || !agent) throw new Error('Missing active agent')
      return createThread({ workspaceId: activeWorkspaceId, agentId: agent.id })
    },
    onError: () => toast.error('Could not start a thread. Check your connection and try again.'),
  })
}
