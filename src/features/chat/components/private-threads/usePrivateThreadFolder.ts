'use client'

import type { DesktopBridge } from '@overlay/desktop-bridge'
import { toast } from '@overlay/ui/primitives'
import type { LocalThreadOwner } from '@/components/desktop/useLocalThreads'
import { threadWorkErrorText } from '@/shared/agents/thread-work'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import type { LocalThread } from './private-thread-types'
import type { useLocalThreadSync } from './useLocalThreadSync'

/** Changes the folder of a thread on this computer, at any time, to one here or one from Overlay Files. */
export function usePrivateThreadFolder({ bridge, owner, threadId, started, sync, setThread, refresh }: {
  bridge: DesktopBridge
  owner: LocalThreadOwner
  threadId: string
  started: boolean
  sync: Pick<ReturnType<typeof useLocalThreadSync>, 'changeFolder'>
  setThread(thread: LocalThread): void
  refresh(): Promise<unknown>
}) {
  const change = async (folder: string | null, files?: Parameters<typeof sync.changeFolder>[1]) => {
    setThread(await sync.changeFolder(async () => (await bridge.call('localThreads.update', { owner, threadId, folder })).thread, files))
    // The line for the change is on the last message, so read it again.
    if (started) await refresh()
  }

  return {
    onFolder: async (folder: string | null) => {
      try {
        await change(folder)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Couldn’t use that folder.')
      }
    },
    onFilesFolder: async (folderId: string, environmentId: string) => {
      try {
        const copied = await overlayAppClient.agentEnvironments.copyFromFiles(owner.workspaceId, environmentId, { folderId })
        await change(copied.path, copied)
        const skipped = copied.skipped.length
        if (skipped) toast(`${skipped} ${skipped === 1 ? 'file wasn’t' : 'files weren’t'} copied: they are too large, or the folder is over its limit.`)
      } catch (error) {
        toast.error(threadWorkErrorText(error, 'Couldn’t copy that folder to this computer.'))
      }
    },
  }
}
