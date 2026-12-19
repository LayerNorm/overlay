import React from 'react'
import { DeferredScreen } from '../../components/navigation/DeferredScreen'
import { useLocalSearchParams } from 'expo-router'
import { ChatScreen } from '../../components/chat/ChatScreen'

export default function ChatConversationRoute(): React.ReactElement {
  const { id } = useLocalSearchParams<{
    id: string
  }>()

  return <DeferredScreen><ChatScreen
      conversationId={id}
      routeKind="detail"
    /></DeferredScreen>
}
