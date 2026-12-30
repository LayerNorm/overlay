import React from 'react'
import { useLocalSearchParams } from 'expo-router'
import { FlightPage } from '../../components/motion/Flight'
import { OpeningHeader } from '../../components/navigation/nativeHeader'
import { DeferredScreen } from '../../components/navigation/DeferredScreen'
import { RoomScreen } from '../../components/chat/RoomScreen'

export default function ChannelRoute(): React.ReactElement {
  const { id } = useLocalSearchParams<{ id: string }>()
  return (
    <>
      <FlightPage id={id} />
      <DeferredScreen opening={<OpeningHeader id={id} />}><RoomScreen conversationId={id} conversationType="channel" /></DeferredScreen>
    </>
  )
}
