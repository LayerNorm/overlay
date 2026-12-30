'use client'

import { useMemo } from 'react'
import { useConvex, useMutation } from 'convex/react'
import { toast } from '@overlay/ui/primitives'
import { confirmAction } from '@/components/dialogs/confirm-action'
import { dispatchChatTitleUpdated } from '@/shared/chat/chat-title'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { useLocalThreadOwner, useLocalThreadsBridge } from './useLocalThreads'

const said = (error: unknown, fallback: string) => { toast.error(error instanceof Error ? error.message : fallback) }

/** Rename and delete for threads on this computer, from the sidebar or the open thread. Null in a browser. */
export function useLocalThreadActions(workspaceId: string | null) {
  const bridge = useLocalThreadsBridge()
  const owner = useLocalThreadOwner(workspaceId)
  const convex = useConvex()
  const stopCopy = useMutation(api.agents.localThreadCopies.stop)
  return useMemo(() => {
    if (!bridge || !owner) return null
    return {
      async rename(threadId: string, title: string) {
        try {
          await bridge.call('localThreads.update', { owner, threadId, title })
          dispatchChatTitleUpdated({ chatId: threadId, title })
        } catch (error) {
          said(error, 'Couldn’t rename the thread.')
        }
      },
      /** Asks first. True once it is gone. */
      async remove(threadId: string): Promise<boolean> {
        const copy = await convex.query(api.agents.localThreadCopies.forThread, { workspaceId: owner.workspaceId, localThreadId: threadId })
          .catch(() => undefined)
        const confirmed = await confirmAction({
          title: 'Delete this thread?',
          description: copy === undefined
            ? 'It is removed from this computer. This can’t be undone.'
            : copy
              ? 'It is removed from this computer, and its synced copy is deleted. This can’t be undone.'
              : 'It is removed from this computer. It isn’t synced, so it has no other copy and this can’t be undone.',
          confirmLabel: 'Delete',
          destructive: true,
        })
        if (!confirmed) return false
        try {
          await bridge.call('localThreads.delete', { owner, threadId })
        } catch (error) {
          said(error, 'Couldn’t delete the thread.')
          return false
        }
        // Its synced copy goes with it.
        if (copy) {
          await stopCopy({ workspaceId: owner.workspaceId, copyId: copy.copyId as Id<'localThreadCopies'> })
            .catch((error: unknown) => said(error, 'The thread is gone from this computer, but its synced copy couldn’t be deleted.'))
        }
        return true
      },
    }
  }, [bridge, convex, owner, stopCopy])
}
