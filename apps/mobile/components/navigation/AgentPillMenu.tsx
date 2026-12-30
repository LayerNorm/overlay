import React from 'react'
import { Image } from 'expo-image'
import type { ThreadActivityStatus } from '../../../../src/shared/agents/thread-activity'
import { THREAD_ACTIVITY_LABELS } from '../../../../src/shared/agents/thread-activity'
import { useTheme } from '../../hooks/useTheme'
import { agentRoleLine } from '../../lib/agentRoleLine'
import { listTimeLabel } from '../../lib/replyBubbles'
import type { AgentRecord, ThreadActivity, ThreadBundle } from '../../services/agentThreadService'
import { DropLine, DropList, DropRow } from '../motion/DropMenu'
import { AgentAvatar } from '../shell/AgentAvatar'
import { T } from '../shell/primitives'

const SHOWN: ReadonlySet<ThreadActivityStatus> = new Set(['working', 'needs_input', 'failed'])

/** What an agent's name opens at the top of a thread: the agent itself, its threads, and a new one. */
export function AgentPillMenu({ agent, threads, activity, currentId, onAgent, onOpen, onNew }: {
  agent: AgentRecord
  threads: NonNullable<ThreadBundle>['threads']
  activity?: ThreadActivity
  currentId: string
  onAgent: () => void
  onOpen: (conversationId: string) => void
  onNew: () => void
}) {
  const { theme, isDark } = useTheme()
  const status = new Map((activity ?? []).map((item) => [item.conversationId, item.status]))
  const listed = threads.filter((thread) => !thread.archivedAt || thread.conversationId === currentId)
    .sort((a, b) => b.lastModified - a.lastModified)
  return (
    <>
      <DropRow
        picture={<AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={42} />}
        title={agent.name} detail={agentRoleLine(agent)} strong onPress={onAgent}
        trailing={<Image alt="" source="sf:chevron.right" style={{ width: 12, height: 12 }} contentFit="contain" tintColor={theme.mutedLight as string} />}
      />
      <DropLine />
      <DropList>
        {listed.map((thread) => {
          const now = status.get(thread.conversationId)
          const current = thread.conversationId === currentId
          return (
            <DropRow
              key={thread.conversationId} title={thread.title || 'Untitled thread'} checked={current} onPress={() => onOpen(thread.conversationId)}
              trailing={current ? null : (
                <T style={{ color: theme.muted, fontSize: 13.5, fontVariant: ['tabular-nums'] }}>
                  {now && SHOWN.has(now) ? THREAD_ACTIVITY_LABELS[now] : listTimeLabel(thread.lastModified)}
                </T>
              )}
            />
          )
        })}
      </DropList>
      <DropLine />
      <DropRow icon="square.and.pencil" title="New thread" onPress={onNew} />
    </>
  )
}
