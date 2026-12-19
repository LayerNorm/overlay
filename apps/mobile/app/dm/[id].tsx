import React from 'react'
import { DeferredScreen } from '../../components/navigation/DeferredScreen'
import { useLocalSearchParams } from 'expo-router'
import { AgentDirectMessageRoute } from '../../components/agents/AgentThreadScreen'

export default function DirectMessageRoute(): React.ReactElement {
  const { id } = useLocalSearchParams<{ id: string }>()
  return <DeferredScreen><AgentDirectMessageRoute conversationId={id} /></DeferredScreen>
}
