'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useConvexAuth, useMutation, usePaginatedQuery, useQuery } from 'convex/react'
import type { UIMessage } from 'ai'
import { Cloud, Laptop } from 'lucide-react'
import { Button, toast } from '@overlay/ui/primitives'
import { AppScreenBody, AppScreenHeader, AppScreenShell } from '@overlay/modules-react/shell'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { AgentCreature } from '@/components/orb/Creature'
import { RoomTranscriptProvider } from '@/components/providers/RoomTranscriptProvider'
import { parseLocalThreadCopyBody } from '@/shared/agents/local-thread-copy'
import type { WorkspaceAgentLike } from './private-thread-types'
import { joinedReply, privateTranscript, replyGroups } from './private-thread-view'
import { LoadMessages, PrivateAgentMessage, PrivateUserMessage } from './PrivateThreadRows'
import { EarlierParts, MoveStatus, movedToComputerText } from './MovedThreadParts'
import { openSettings, UPGRADE_SETTINGS } from '@/shared/app/settings-location'
import type { PrivateThreadPanel } from './PrivateThreadExperience'

const PAGE = 100
const NOOP = () => {}

/**
 * A synced thread from someone's computer, opened anywhere else (internal/develop/private-threads.md). It runs on that
 * computer, so here it can only be read, as it was after its last turn, or continued in a new cloud thread whose agent
 * reads it first. Only the person who synced it can open it.
 */
export function SyncedThreadCopy({ workspaceId, threadId, agent, headerActions, panel, fallback }: {
  workspaceId: string
  threadId: string
  agent: WorkspaceAgentLike
  headerActions?: ReactNode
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
  return <CopyView workspaceId={workspaceId} copy={copy} agent={agent} headerActions={headerActions} panel={panel} />
}

function CopyView({ workspaceId, copy, agent, headerActions, panel }: {
  workspaceId: string
  copy: { copyId: string; title: string; computerName: string | null; agentId: string; continuesConversationId?: string | null }
  agent: WorkspaceAgentLike
  headerActions?: ReactNode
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
  const transcript = useMemo(() => ({ messages: privateTranscript(messages, false), room: null, privateThread: null }), [messages])
  const computer = copy.computerName ?? 'another computer'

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

  return (
    <RoomTranscriptProvider value={transcript as never}>
      <AppScreenShell contentClassName="flex min-h-0" {...panel} rightPanelOpen={Boolean(panel?.rightPanel)} rightPanelOverlayLabel="Thread panel">
        <div className="relative flex min-h-0 w-full min-w-0 flex-1 flex-col">
          <AppScreenHeader
            title={copy.title}
            breadcrumbs={[{ label: agent.name, leading: <AgentCreature agent={agent} size={22} isDefault={agent.isDefault} /> }]}
            actions={headerActions ? <div className="flex items-center gap-1">{headerActions}</div> : undefined}
          />
          <AppScreenBody padding="none" maxWidth="none" scroll="hidden" className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-4">
              <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col gap-4 py-6">
                {copy.continuesConversationId ? (
                  <>
                    <EarlierParts workspaceId={workspaceId} last={{ kind: 'cloud', id: copy.continuesConversationId }} agent={agent} />
                    <MoveStatus text={movedToComputerText({ computerName: copy.computerName, synced: true })} />
                  </>
                ) : null}
                {replyGroups(messages).map(joinedReply).map((message, index) => (
                  <div key={`${message.id}:${index}`}>
                    {message.role === 'user' ? <PrivateUserMessage message={message} /> : (
                      <PrivateAgentMessage message={message} agent={agent}
                        streaming={false} latest={false} onApprove={NOOP} onAnswer={NOOP} />
                    )}
                  </div>
                ))}
                {status === 'CanLoadMore' || status === 'LoadingMore'
                  ? <LoadMessages label="newer" loading={status === 'LoadingMore'} onLoad={() => loadMore(PAGE)} />
                  : null}
              </div>
            </div>
            <div className="@container w-full min-w-0 shrink-0 px-3 pb-5 pt-2 sm:px-4">
              <div role="note" className="mx-auto flex max-w-4xl flex-wrap items-center gap-3 rounded-2xl border border-(--border) bg-(--surface-subtle) px-4 py-3">
                <Laptop size={16} strokeWidth={1.75} className="shrink-0 text-(--muted)" />
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <p className="text-[13px] text-(--foreground)">This thread runs on {computer}</p>
                  <p className="text-xs leading-relaxed text-(--muted-light)">
                    Open Overlay there to continue it, or continue it here in a new cloud thread.
                  </p>
                </div>
                <Button size="sm" variant="secondary" disabled={continuing} onClick={() => void startCloudThread()} className="w-full min-w-0 gap-1.5 @lg:w-auto">
                  <Cloud size={14} strokeWidth={1.75} />
                  {continuing ? 'Starting…' : 'Continue in the cloud'}
                </Button>
              </div>
            </div>
          </AppScreenBody>
        </div>
      </AppScreenShell>
    </RoomTranscriptProvider>
  )
}
