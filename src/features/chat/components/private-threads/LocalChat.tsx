'use client'

import { useEffect, useState } from 'react'
import { chatGreetingLine } from '@overlay/chat-core'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import { ComposerNotice } from '@overlay/chat-react'
import { useLocalChatModel } from '@/components/desktop/local-chat-model'
import { useLocalThreadMarks } from '@/components/desktop/useLocalThreadMarks'
import { useLocalThreadOwner, useLocalThreadsBridge, type LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { useAgentDirectory } from '@/hooks/use-agent-directory'
import { isLocalChatId, newLocalChatId } from '@/shared/agents/private-threads'
import { ChatRouteSkeleton } from '../ChatSkeletons'
import { OwnModelMenu } from './OwnModelMenu'
import { PrivateThreadExperience } from './PrivateThreadExperience'

const NOOP = () => {}
const NO_DRAFT = { dirty: false, permissionMode: 'ask' } as const

/** Opening a new chat twice at once must not start two. */
const opening = new Map<string, Promise<string>>()

/** The chat here that nothing was said in yet, or a new one. */
async function blankChat(bridge: DesktopBridge, owner: LocalThreadOwner, agentId: string, archived: Record<string, number>): Promise<string> {
  // Without paging the desktop app returns every thread; with it, a chat just started is on the first page.
  const { threads } = await bridge.call('localThreads.list', { owner })
  const empty = threads.find((thread) => isLocalChatId(thread.id) && !thread.model && !thread.continues && !archived[thread.id])
  if (empty) return empty.id
  const threadId = newLocalChatId()
  await bridge.call('localThreads.create', { owner, threadId, agentId, folder: null })
  return threadId
}

/**
 * A chat that runs and is stored on this computer (internal/develop/private-threads.md): a local thread with the
 * Overlay agent, in the chat page's clothes. Without an id it opens a blank one.
 */
export function LocalChat({ conversationId, workspaceId, firstName, onCloud }: {
  conversationId: string | null
  workspaceId: string
  firstName?: string
  /** A new chat in the cloud instead of this blank one. */
  onCloud(): void
}) {
  const bridge = useLocalThreadsBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const directory = useAgentDirectory()
  const agent = directory.workspaceId === workspaceId ? directory.agents?.find((item) => item.isDefault) ?? null : null
  const agentId = agent?.id
  const [modelId, setModelId] = useLocalChatModel(workspaceId)
  const [archived] = useLocalThreadMarks('archived', workspaceId)
  const [, setUnread] = useLocalThreadMarks('unread', workspaceId)
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (conversationId || !bridge || !owner || !agentId) return
    let live = true
    const key = JSON.stringify(owner)
    const open = opening.get(key) ?? blankChat(bridge, owner, agentId, archived).finally(() => opening.delete(key))
    opening.set(key, open)
    open.then((id) => {
      if (!live) return
      const url = new URL(window.location.href)
      url.searchParams.set('id', id)
      window.history.replaceState(null, '', url.href)
      window.dispatchEvent(new CustomEvent('overlay:chat-route-selected', { detail: { chatId: id, view: url.searchParams.get('view') } }))
    }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [agentId, archived, attempt, bridge, conversationId, owner])

  // Opening a chat reads it.
  useEffect(() => {
    if (!conversationId) return
    // Without an owner or storage nothing was marked, so there is nothing to clear.
    try { setUnread(conversationId, false) } catch {}
  }, [conversationId, setUnread])

  if (failed) {
    return (
      <div className="flex h-full items-end p-4">
        <ComposerNotice action={{ label: 'Try again', onSelect: () => { setFailed(false); setAttempt((value) => value + 1) } }}>
          Couldn’t start a chat on this computer.
        </ComposerNotice>
      </div>
    )
  }
  if (!conversationId || !agent) return <ChatRouteSkeleton />
  const chatAgent = modelId ? { ...agent, modelId } : agent
  return (
    <PrivateThreadExperience
      key={conversationId}
      threadId={conversationId}
      workspaceId={workspaceId}
      agent={chatAgent}
      permissionDraft={NO_DRAFT}
      agentPanel={{ agent, panelOpen: false, onTogglePanel: NOOP }}
      surface={{
        subject: 'This chat',
        emptyTitle: 'New chat',
        greeting: chatGreetingLine(firstName),
        onModel: setModelId,
        leaveHref: '/app/chat',
        onCloudBlank: onCloud,
        controls: bridge ? <OwnModelMenu bridge={bridge} workspaceId={workspaceId} modelId={chatAgent.modelId} request={{ onModel: setModelId }} /> : null,
      }}
    />
  )
}
