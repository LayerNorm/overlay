import React from 'react'
import { useLocalSearchParams } from 'expo-router'
import { AgentPage } from '../../components/agents/AgentPage'
import { useWorkspace } from '../../contexts/WorkspaceContext'

/** An agent's page. `thread` is the thread it was opened from; `section` opens one part as its own page. */
export default function AgentRoute(): React.ReactElement {
  const { id, thread, section } = useLocalSearchParams<{ id: string; thread?: string; section?: string }>()
  const { activeWorkspaceId } = useWorkspace()
  return <AgentPage key={`${activeWorkspaceId}:${id}`} agentId={id} conversationId={thread} section={section} />
}
