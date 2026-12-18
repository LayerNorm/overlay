'use client'

import { useRef } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { agentThreadHref, type AgentsPanelView } from '@/components/layout/sidebar-nav'
import { requireShortcutHotkey } from '@/shared/shortcuts/shortcut-registry'
import { NEW_AGENT_EVENT } from '@/shared/workspace/sidebar-events'

export const workspaceShortcutOptions = {
  preventDefault: true,
  enableOnFormTags: true,
  enableOnContentEditable: true,
  ignoreEventWhen: (event: KeyboardEvent) => event.repeat || event.isComposing || event.defaultPrevented ||
    Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]')),
}

export function useNewAgentShortcut(onNewAgent: () => void) {
  useHotkeys(requireShortcutHotkey('navigation.newAgent'), onNewAgent, workspaceShortcutOptions, [onNewAgent])
}

/** An open agent workspace handles this directly. Other surfaces need to navigate first. */
export function requestNewAgent(navigate: (href: string) => void, target: EventTarget = window) {
  if (target.dispatchEvent(new Event(NEW_AGENT_EVENT, { cancelable: true }))) {
    navigate('/app/agents?createAgent=1')
  }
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
