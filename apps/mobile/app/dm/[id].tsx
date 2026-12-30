import React from 'react'
import { DeferredScreen } from '../../components/navigation/DeferredScreen'
import { useLocalSearchParams } from 'expo-router'
import { FlightPage } from '../../components/motion/Flight'
import { OpeningHeader } from '../../components/navigation/nativeHeader'
import { AgentDirectMessageRoute } from '../../components/agents/AgentThreadScreen'

export default function DirectMessageRoute(): React.ReactElement {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <>
      <FlightPage id={id} />
      <DeferredScreen opening={<OpeningHeader id={id} />}><AgentDirectMessageRoute conversationId={id} /></DeferredScreen>
    </>
  )
}
