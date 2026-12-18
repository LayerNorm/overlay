'use client'

import { useRef } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { agentThreadHref, type AgentsPanelView } from '@/components/layout/sidebar-nav'
import { requireShortcutHotkey } from '@/shared/shortcuts/shortcut-registry'

export const workspaceShortcutOptions = {
  preventDefault: true,
  enableOnFormTags: true,
  enableOnContentEditable: true,
  ignoreEventWhen: (event: KeyboardEvent) => event.repeat || event.isComposing || event.defaultPrevented ||
    Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]')),
}

export function useNewThreadShortcut({ agentId, scope, create, onError }: {
  agentId: string | null
  scope: AgentsPanelView
  create: () => Promise<{ conversationId: string }>
  onError: () => void
}) {
  const creating = useRef(false)
  useHotkeys(requireShortcutHotkey('navigation.newThread'), async () => {
    if (!agentId || creating.current) return
    const from = window.location.href
    creating.current = true
    try {
      const thread = await create()
      // Do not take the user back if they left the thread during the mutation.
      if (window.location.href !== from) return
      window.history.pushState(null, '', agentThreadHref(window.location.pathname, agentId, thread.conversationId, scope))
    } catch {
      onError()
    } finally {
      creating.current = false
    }
  }, workspaceShortcutOptions, [agentId, scope, create, onError])
}
