import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert } from 'react-native'
import type { GitHubRepositoryResource } from '@overlay/api-client'
import {
  applyComputerChoice, applyFolderChoice, threadWorkErrorText, type ThreadComputer, type ThreadFolder, type ThreadWork,
} from '../../../src/shared/agents/thread-work'
import { errorText } from '../lib/errorText'
import { connectGitHub } from '../services/connectedAppsService'
import { api, mutateConvex, type Id } from '../services/convexClient'
import { mobileOverlayAppClient } from '../services/overlayClient'
import { useLiveResource } from './useLiveResource'

/** Where a cloud thread's agent works: its computer and folder, both changeable between replies (internal/develop/thread-folders.md). */
export function useThreadPlace(args: { workspaceId: string; agentId: string; conversationId: string; enabled: boolean }) {
  const { workspaceId, agentId, enabled } = args
  const conversationId = args.conversationId as Id<'conversations'>
  const scope = useMemo(() => (enabled ? { workspaceId, agentId } : null), [agentId, enabled, workspaceId])
  const thread = useMemo(() => (scope ? { ...scope, conversationId } : null), [conversationId, scope])
  const saved = useLiveResource(api.agents.threadWork.get, thread)
  const options = useLiveResource(api.agents.threadWork.options, scope)
  const changes = useLiveResource(api.agents.threadWork.folderChanges, thread)
  const cloudAllowed = useLiveResource(api.agents.threadMoves.cloudAllowed, enabled ? { workspaceId } : null)
  /** Shown at once, until the saved choice says the same. */
  const [choosing, setChoosing] = useState<ThreadWork | null>(null)
  const [repositories, setRepositories] = useState<GitHubRepositoryResource[] | null>(null)
  const connected = Boolean(options.data?.githubConnected)
  const work = choosing ?? saved.data ?? null

  const update = useCallback(async (next: ThreadWork) => {
    if (!thread) return
    setChoosing(next)
    try {
      await mutateConvex(api.agents.threadWork.set, { ...thread, work: next })
    } catch (error) {
      Alert.alert('Not changed', threadWorkErrorText(error, 'Could not change where this thread works. Try again.'))
    } finally {
      setChoosing(null)
    }
  }, [thread])

  const loadRepositories = useCallback(() => {
    if (!connected || repositories) return
    void mobileOverlayAppClient.github.repositories(workspaceId)
      .then((result) => setRepositories(result.repositories))
      .catch(() => setRepositories([]))
  }, [connected, repositories, workspaceId])
  // Connecting GitHub happens in the browser; its repositories load once that is done.
  useEffect(() => { if (!connected) setRepositories(null) }, [connected])

  const computer: ThreadComputer = work?.computer ?? { kind: 'cloud' }
  return {
    ready: Boolean(work && options.data),
    saving: choosing !== null,
    work,
    options: options.data ?? null,
    changes: changes.data ?? [],
    computerName: computer.kind === 'mac' ? options.data?.macs.find((mac) => mac.environmentId === computer.environmentId)?.name ?? null : null,
    cloudNeedsPlan: cloudAllowed.data === false,
    repositories: connected ? repositories : [],
    chooseComputer: (next: ThreadComputer) => { if (work) void update(applyComputerChoice(work, next)) },
    chooseFolder: (next: ThreadFolder | null) => { if (work) void update(applyFolderChoice(work, next)) },
    loadRepositories,
    connectGitHub: () => void connectGitHub(workspaceId)
      .catch((reason: unknown) => Alert.alert('GitHub wasn’t connected', errorText(reason, 'Try again in a moment.'))),
  }
}

export type ThreadPlace = ReturnType<typeof useThreadPlace>
