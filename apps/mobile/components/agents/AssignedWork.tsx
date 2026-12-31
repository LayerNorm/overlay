import React from 'react'
import { useRouter } from 'expo-router'
import type { FunctionReturnType } from 'convex/server'
import { useTheme } from '../../hooks/useTheme'
import type { api } from '../../services/convexClient'
import { assignmentActivityStatus } from '../../../../src/shared/agents/assignment-status'
import { THREAD_ACTIVITY_LABELS } from '../../../../src/shared/agents/thread-activity'
import { AgentAvatar } from '../shell/AgentAvatar'
import { Group, GroupRow } from '../ui/Grouped'

type Assignment = FunctionReturnType<typeof api.collaboration.agentAssignments.forConversation>['assignments'][number]

/** Work agents gave each other in one conversation, the newest first. Tapping one opens where it happens. */
export function AssignedWork({ assignments }: { assignments: readonly Assignment[] }) {
  const { theme, isDark } = useTheme()
  const router = useRouter()
  return (
    <Group inset={58}>
      {[...assignments].reverse().map((item) => {
        const status = assignmentActivityStatus(item.status)
        const reason = item.disposition === 'excluded' ? 'Not used' : status === 'failed' ? item.failureReason : undefined
        return (
          <GroupRow key={item.assignmentId} title={item.title} detail={[item.agentName, THREAD_ACTIVITY_LABELS[status], reason].filter(Boolean).join(' · ')}
            picture={<AgentAvatar agent={{ name: item.agentName, ...item.agent }} dark={isDark} foreground={theme.foreground} size={28} />}
            onPress={() => router.push({ pathname: '/dm/[id]', params: { id: item.conversationId } })} />
        )
      })}
    </Group>
  )
}
