'use client'

import { useMutation } from 'convex/react'
import { toast } from '@overlay/ui/primitives'
import { renameItem } from '@/components/dialogs/item-dialogs'
import { dispatchChatTitleUpdated } from '@/shared/chat/chat-title'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'

/** Asks for a new name for the open agent thread and saves it. */
export function useRenameAgentThread({ workspaceId, agentId, conversationId, title }: {
  workspaceId: string | null | undefined
  agentId: string | undefined
  conversationId: string
  title: string
}) {
  const rename = useMutation(api.agents.threads.rename)
  return () => renameItem(title, (name) => {
    if (!workspaceId || !agentId) return
    void rename({ workspaceId, agentId, conversationId: conversationId as Id<'conversations'>, title: name }).then(
      () => dispatchChatTitleUpdated({ chatId: conversationId, title: name }),
      () => toast.error('Could not rename this thread.'),
    )
  })
}
