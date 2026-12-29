'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useConvexAuth, useMutation, usePaginatedQuery, useQuery } from 'convex/react'
import type { UIMessage } from 'ai'
import { Cloud, Laptop } from 'lucide-react'
import { Button, toast } from '@overlay/ui/primitives'
import { AppScreenBody, AppScreenShell } from '@overlay/modules-react/shell'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { FLOATING_BAR_INSET } from '@/components/layout/FloatingBar'
import { AgentThreadHeader, type AgentPanelControl } from '../AgentThreadHeader'
import { RoomTranscriptProvider } from '@/components/providers/RoomTranscriptProvider'
import { parseLocalThreadCopyBody } from '@/shared/agents/local-thread-copy'
import type { WorkspaceAgentLike } from './private-thread-types'
import { privateTranscript } from './private-thread-view'
import { LoadMessages } from './PrivateThreadRows'
import { EarlierParts, MoveStatus, ReadOnlyMessages, movedToComputerText } from './MovedThreadParts'
import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import type { PrivateThreadPanel } from './PrivateThreadExperience'
import { RemoteThreadPanel } from './RemoteThreadPanel'
import { useRemoteThread, type RemoteAvailability } from './useRemoteThread'

const PAGE = 100

/**
 * A synced thread from someone's computer, opened anywhere else (internal/develop/private-threads.md). It can be read,
 * continued on that computer while Overlay is open there, or continued in a new cloud thread whose agent reads it first. Only the person who synced it can open it.
 */
export function SyncedThreadCopy({ workspaceId, threadId, agent, agentPanel, panel, fallback }: {
  workspaceId: string
  threadId: string
  agent: WorkspaceAgentLike
  agentPanel: AgentPanelControl
  panel?: PrivateThreadPanel
  /** Shown when the thread isn't synced. */
  fallback: ReactNode
}) {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const copy = useQuery(api.agents.localThreadCopies.forThread,
    isAuthenticated && !isLoading ? { workspaceId, localThreadId: threadId } : 'skip')
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  // The thread moved to the cloud: its link opens the cloud thread.
  const movedTo = copy?.movedTo ?? null
  useEffect(() => {
    if (!movedTo) return
    const params = new URLSearchParams(search?.toString() ?? '')
    params.set('id', movedTo)
    router.replace(`${pathname}?${params.toString()}`)
  }, [movedTo, pathname, router, search])
  if (copy === undefined || movedTo) return null
  if (!copy) return <>{fallback}</>
  return <CopyView workspaceId={workspaceId} copy={copy} agent={agent} agentPanel={agentPanel} panel={panel} />
}

function CopyView({ workspaceId, copy, agent, agentPanel, panel }: {
  workspaceId: string
  copy: { copyId: string; title: string; computerName: string | null; folderName?: string | null; agentId: string; continuesConversationId?: string | null; continuesImportId?: string | null }
  agent: WorkspaceAgentLike
  agentPanel: AgentPanelControl
  panel?: PrivateThreadPanel
}) {
  const router = useRouter()
  const pathname = usePathname()
  const search = useSearchParams()
  const continueInCloud = useMutation(api.agents.localThreadCopies.continueInCloud)
  const [continuing, setContinuing] = useState(false)
  const { results, status, loadMore } = usePaginatedQuery(
    api.agents.localThreadCopies.messages,
    { workspaceId, copyId: copy.copyId as Id<'localThreadCopies'> },
    { initialNumItems: PAGE },
  )
  const messages = useMemo(
    () => results.map((row) => parseLocalThreadCopyBody(row.body)).filter((message): message is NonNullable<typeof message> => Boolean(message)) as unknown as UIMessage[],
    [results],
  )
  const remote = useRemoteThread({ workspaceId, copyId: copy.copyId, saved: messages, complete: status === 'Exhausted' })
  const { continuing: onComputer, running } = remote
  const transcript = useMemo(() => ({ messages: privateTranscript(remote.messages, running), room: null, privateThread: null }), [remote.messages, running])
  const computer = copy.computerName ?? UNNAMED_COMPUTER
  // Continuing needs the end of the thread.
  useEffect(() => {
    if (onComputer && status === 'CanLoadMore') loadMore(PAGE)
  }, [loadMore, onComputer, status])

  const cloudAllowed = useQuery(api.agents.threadMoves.cloudAllowed, { workspaceId })
  const startCloudThread = async () => {
    // Free runs threads on the person's computer only.
    if (cloudAllowed === false) {
      openSettings(UPGRADE_SETTINGS)
      return
    }
    setContinuing(true)
    try {
      const { conversationId } = await continueInCloud({ workspaceId, copyId: copy.copyId as Id<'localThreadCopies'> })
      const params = new URLSearchParams(search?.toString() ?? '')
      params.set('id', conversationId)
      router.push(`${pathname}?${params.toString()}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message.replace(/^.*ConvexError: /, '').split('\n')[0] : 'Couldn’t start a cloud thread.')
      setContinuing(false)
    }
  }

  const earlier = copy.continuesImportId ? (
    <EarlierParts workspaceId={workspaceId} last={{ kind: 'import', id: copy.continuesImportId }} agent={agent} />
  ) : copy.continuesConversationId ? (
    <>
      <EarlierParts workspaceId={workspaceId} last={{ kind: 'cloud', id: copy.continuesConversationId }} agent={agent} />
      <MoveStatus text={movedToComputerText({ computerName: copy.computerName, synced: true })} />
    </>
  ) : null

  return (
    <RoomTranscriptProvider value={transcript as never}>
      <AppScreenShell contentClassName="flex min-h-0" {...panel} rightPanelOpen={Boolean(panel?.rightPanel)} rightPanelOverlayLabel="Thread panel">
        <div className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col">
          <AgentThreadHeader {...agentPanel} title={copy.title} syncing={status === 'LoadingFirstPage'} />
          <AppScreenBody padding="none" maxWidth="none" scroll="hidden" className="flex min-h-0 flex-1 flex-col">
            {onComputer ? (
              <RemoteThreadPanel workspaceId={workspaceId} copyId={copy.copyId} remote={remote} agent={agent} blocked={agentPanel.blocked}
                computerName={computer} folderName={copy.folderName ?? null} earlier={earlier}
                cloudNeedsPlan={cloudAllowed === false} onCloud={() => void startCloudThread()} />
            ) : (
              <>
                <div className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-4 ${FLOATING_BAR_INSET}`}>
                  <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col gap-4 pb-6 pt-2">
                    {earlier}
                    <ReadOnlyMessages messages={remote.messages} agent={agent} />
                    {status === 'CanLoadMore' || status === 'LoadingMore'
                      ? <LoadMessages label="newer" loading={status === 'LoadingMore'} onLoad={() => loadMore(PAGE)} />
                      : null}
                    {remote.error && remote.draft.text
                      ? <p role="alert" className="text-center text-sm text-destructive">{remote.error} Your message is kept for when you continue.</p> : null}
                    {remote.lost ? <MoveStatus text={`Stopped because ${midSentence(computer)} isn’t available`} /> : null}
                  </div>
                </div>
                <ContinueBar computer={computer} availability={remote.availability} starting={continuing}
                  onCloud={() => void startCloudThread()} onComputer={remote.start} />
              </>
            )}
          </AppScreenBody>
        </div>
      </AppScreenShell>
    </RoomTranscriptProvider>
  )
}

const UNNAMED_COMPUTER = 'Your computer'
const midSentence = (computer: string) => computer === UNNAMED_COMPUTER ? 'your computer' : computer

const BAR_TEXT: Record<RemoteAvailability, (computer: string) => [title: string, note: string]> = {
  online: (computer) => [`This thread runs on ${midSentence(computer)}`, 'Continue it from here, or start a cloud copy.'],
  offline: (computer) => [`${computer} is offline`, 'Open Overlay on it to continue there, or continue in the cloud.'],
  off: (computer) => [`${computer} is off for agents`, 'Turn it on in Settings, or continue in the cloud.'],
  removed: () => ['This computer was removed', 'Connect it again in Overlay on it, or continue in the cloud.'],
  unknown: (computer) => [`This thread runs on ${midSentence(computer)}`, 'Open Overlay there to continue it, or continue it here in a new cloud thread.'],
}

/** Under a synced thread that isn't being continued here: where it runs, and the ways to go on. */
export function ContinueBar({ computer, availability, starting, onCloud, onComputer }: {
  computer: string
  availability: RemoteAvailability
  starting: boolean
  onCloud(): void
  onComputer(): void
}) {
  const [title, note] = BAR_TEXT[availability](computer)
  return (
    <div className="@container w-full min-w-0 shrink-0 px-3 pb-5 pt-2 sm:px-4">
      <div role="note" className="mx-auto flex max-w-4xl flex-wrap items-center gap-3 rounded-[18px] bg-(--soft-group) px-4 py-3">
        <Laptop size={16} strokeWidth={1.75} className="shrink-0 text-(--muted)" />
        <div className="min-w-0 flex-1 basis-56 wrap-anywhere">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-(--foreground)">
            {availability === 'unknown' ? null : (
              <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${availability === 'online' ? 'bg-green-500' : 'bg-(--muted-light)'}`} />
            )}
            {title}
          </p>
          <p className="text-xs leading-relaxed text-(--muted)">{note}</p>
        </div>
        <div className="flex w-full flex-wrap gap-2 @2xl:w-auto">
          <Button size="sm" variant="secondary" disabled={starting} onClick={onCloud} className="min-w-0 flex-1 gap-1.5 @2xl:flex-none">
            <Cloud size={14} strokeWidth={1.75} />
            {starting ? 'Starting…' : 'Continue in the cloud'}
          </Button>
          {availability === 'off' ? (
            <Button size="sm" variant="secondary" onClick={() => openSettings('/app/settings?section=computers')} className="min-w-0 flex-1 @2xl:flex-none">Open Settings</Button>
          ) : null}
          {availability === 'online' ? (
            <Button size="sm" disabled={starting} onClick={onComputer} className="min-w-0 flex-1 gap-1.5 @2xl:flex-none">
              <Laptop size={14} strokeWidth={1.75} />
              Continue on your computer
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
