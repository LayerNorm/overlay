import { Suspense } from 'react'
import { AgentConversationWorkspace } from '@/features/agents/components/AgentConversationWorkspace'
import { AgentThreadRouteSkeleton } from '@/features/chat/components/ChatSkeletons'

export default function AgentsPage() {
  return (
    <Suspense fallback={<AgentThreadRouteSkeleton />}>
      <AgentConversationWorkspace />
    </Suspense>
  )
}
