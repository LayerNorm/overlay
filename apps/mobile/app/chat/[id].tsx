import React from 'react'
import { DeferredScreen } from '../../components/navigation/DeferredScreen'
import { useLocalSearchParams } from 'expo-router'
import { FlightPage } from '../../components/motion/Flight'
import { OpeningHeader } from '../../components/navigation/nativeHeader'
import { ChatScreen } from '../../components/chat/ChatScreen'

export default function ChatConversationRoute(): React.ReactElement {
  const { id, message } = useLocalSearchParams<{
    id: string
    message?: string
  }>()

  return (
    <>
      <FlightPage id={id} />
      <DeferredScreen opening={<OpeningHeader id={id} />}><ChatScreen conversationId={id} routeKind="detail" openTurnId={message} /></DeferredScreen>
    </>
  )
}
