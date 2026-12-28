'use client'

import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQueries, useQuery, type RequestForQueries } from 'convex/react'
import { toast } from '@overlay/ui/primitives'
import type { GitHubRepositoryResource } from '@overlay/api-client'
import { api } from '../../../../../convex/_generated/api'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { useThisComputer } from '@/components/desktop/useThisComputer'
import {
  applyComputerChoice, applyFolderChoice, threadWorkErrorText, type ThreadComputer, type ThreadFolder, type ThreadWork,
} from '@/shared/agents/thread-work'
import type { TimedFolderChange } from '@/shared/agents/folder-changes'
import { navigateToExternalFlow } from '@/components/chrome/chrome-extension'

/**
 * A cloud thread's computer and the folder it works in (internal/develop/thread-folders.md). A thread on this computer
 * is a private thread instead (internal/develop/private-threads.md). Both can change between replies, and the thread
 * says so (`folderChanges`). A cloud thread may use one of the person's own computers, chosen here or allowed when the
 * agent asks; it can be continued on any device.
 */

const CLOUD_COMPUTER: ThreadComputer = { kind: 'cloud' }

/** The lines saying where a thread's folder or computer changed. Failing to read them leaves them out, not the thread. */
function useThreadFolderChanges(scope: { workspaceId: string; agentId: string } | null, conversationId: string): TimedFolderChange[] | undefined {
  const queries = useMemo((): RequestForQueries => (scope
    ? { changes: { query: api.agents.threadWork.folderChanges, args: { ...scope, conversationId } } }
    : {}), [conversationId, scope])
  const changes: unknown = useQueries(queries).changes
  return Array.isArray(changes) ? changes : undefined
}

export function useThreadWork(args: { workspaceId: string | null; agentId: string | null; conversationId: string; started: boolean; busy: boolean; enabled: boolean }) {
  const { workspaceId, agentId, conversationId, started } = args
  const enabled = args.enabled && Boolean(workspaceId && agentId)
  const scope = useMemo(() => (enabled && workspaceId && agentId ? { workspaceId, agentId } : null), [agentId, enabled, workspaceId])
  const work = useQuery(api.agents.threadWork.get, scope ? { ...scope, conversationId: conversationId as never } : 'skip')
  const folderChanges = useThreadFolderChanges(started ? scope : null, conversationId)
  const options = useQuery(api.agents.threadWork.options, scope ?? 'skip')
  const save = useMutation(api.agents.threadWork.set)
  const thisComputer = useThisComputer(enabled ? workspaceId : null)
  const [repositories, setRepositories] = useState<GitHubRepositoryResource[] | null>(null)

  const current: ThreadWork | null = work ?? null
  const computer: ThreadComputer = current?.computer ?? CLOUD_COMPUTER
  const folder = current?.folders[0] ?? null
  const local = computer.kind === 'mac'
  /** Every cloud thread can be continued anywhere; one that uses a computer reaches it while that computer is online. */
  const readOnly: boolean | null = current ? false : null
  const computerName = computer.kind === 'mac'
    ? options?.macs.find((mac) => mac.environmentId === computer.environmentId)?.name ?? null
    : null

  const update = useCallback((next: ThreadWork) => {
    if (!scope) return
    void save({ ...scope, conversationId: conversationId as never, work: next }).catch((error: unknown) => {
      toast.error(threadWorkErrorText(error, 'Couldn’t change where this thread works.'))
    })
  }, [conversationId, save, scope])

  const chooseComputer = useCallback((next: ThreadComputer) => {
    if (current) update(applyComputerChoice(current, next))
  }, [current, update])

  const chooseFolder = useCallback((next: ThreadFolder | null) => {
    if (current) update(applyFolderChoice(current, next))
  }, [current, update])

  const loadRepositories = useCallback(() => {
    if (!workspaceId || !options?.githubConnected || repositories) return
    void overlayAppClient.github.repositories(workspaceId)
      .then((result) => setRepositories(result.repositories))
      .catch(() => setRepositories([]))
  }, [options?.githubConnected, repositories, workspaceId])

  const connectGitHub = useCallback(() => {
    if (!workspaceId) return
    navigateToExternalFlow(overlayAppClient.github.connectUrl(workspaceId, `${window.location.pathname}${window.location.search}`))
  }, [workspaceId])

  return {
    /** False until the thread's choice and its options have loaded. */
    ready: Boolean(current && options),
    started,
    /** A reply is being written; it copied the folder when it began, so the folder and computer wait for it. */
    busy: args.busy,
    folderChanges,
    work: current,
    computer,
    folder,
    local,
    readOnly,
    computerName,
    options: options ?? null,
    repositories,
    thisComputer,
    chooseComputer,
    chooseFolder,
    loadRepositories,
    connectGitHub,
  }
}

export type ThreadWorkControls = ReturnType<typeof useThreadWork>
