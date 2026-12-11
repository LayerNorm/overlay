'use client'

import { useMemo } from 'react'
import { usePaginatedQuery } from 'convex/react'
import type { UIMessage } from 'ai'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { parseLocalThreadCopyBody } from '@/shared/agents/local-thread-copy'
import type { ReplyAgent } from './PrivateThreadRows'
import { LoadMessages, PrivateAgentMessage, PrivateUserMessage } from './PrivateThreadRows'

/**
 * The earlier part of a thread that moved between the cloud and the person's computer
 * (internal/develop/private-threads.md, "Moving a thread"). It is shown above the part that runs here, read-only, with
 * a status line where the thread moved. Only the person whose thread it is can read it.
 */

const PAGE = 100
const NOOP = () => {}

/** Where the thread moved: one centred line, no rules either side. */
export function MoveStatus({ text }: { text: string }) {
  return (
    <div role="status" data-thread-move="" className="flex justify-center py-2 text-center text-xs text-(--muted)">
      {text}
    </div>
  )
}

/** "Moved to MacBook Pro · Payroll folder copied down · Synced". */
export function movedToComputerText(args: { computerName: string | null; folderName?: string | null; synced?: boolean | null }) {
  return [
    `Moved to ${args.computerName ?? 'your computer'}`,
    args.folderName ? `${args.folderName} folder copied down` : null,
    args.synced === true ? 'Synced' : args.synced === false ? 'Not synced' : null,
  ].filter(Boolean).join(' · ')
}

/** "Moved to the cloud · Payroll synced to Files". */
export function movedToCloudText(folderName?: string | null) {
  return ['Moved to the cloud', folderName ? `${folderName} synced to Files` : null].filter(Boolean).join(' · ')
}

function EarlierRows({ messages, agent, status, onLoad }: {
  messages: UIMessage[]
  agent: ReplyAgent
  status: string
  onLoad(): void
}) {
  return (
    <div data-earlier-thread="" className="flex flex-col gap-4">
      {messages.map((message, index) => (
        <div key={`${message.id}:${index}`}>
          {message.role === 'user' ? <PrivateUserMessage message={message} /> : (
            <PrivateAgentMessage message={message} agent={agent} continues={messages[index - 1]?.role === 'assistant'}
              streaming={false} latest={false} onApprove={NOOP} onAnswer={NOOP} />
          )}
        </div>
      ))}
      {status === 'CanLoadMore' || status === 'LoadingMore'
        ? <LoadMessages label="newer" loading={status === 'LoadingMore'} onLoad={onLoad} />
        : null}
    </div>
  )
}

/** The cloud part of a thread that now runs on this computer. */
export function EarlierCloudMessages({ workspaceId, conversationId, agent }: {
  workspaceId: string
  conversationId: string
  agent: ReplyAgent
}) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.agents.threadMoves.earlierMessages,
    { workspaceId, conversationId: conversationId as Id<'conversations'> },
    { initialNumItems: PAGE },
  )
  const messages = useMemo(() => results.map((row) => ({
    id: row.id, role: row.role, parts: [{ type: 'text' as const, text: row.text }],
  })) as UIMessage[], [results])
  return <EarlierRows messages={messages} agent={agent} status={status} onLoad={() => loadMore(PAGE)} />
}

/** The part of a thread said on the person's computer, before it moved to the cloud. */
export function EarlierComputerMessages({ workspaceId, copyId, agent }: {
  workspaceId: string
  copyId: string
  agent: ReplyAgent
}) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.agents.localThreadCopies.messages,
    { workspaceId, copyId: copyId as Id<'localThreadCopies'> },
    { initialNumItems: PAGE },
  )
  const messages = useMemo(
    () => results.map((row) => parseLocalThreadCopyBody(row.body)).filter((message): message is NonNullable<typeof message> => Boolean(message)) as unknown as UIMessage[],
    [results],
  )
  return <EarlierRows messages={messages} agent={agent} status={status} onLoad={() => loadMore(PAGE)} />
}
