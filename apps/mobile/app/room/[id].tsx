import React from 'react'
import { useLocalSearchParams } from 'expo-router'
import { RoomPage } from '../../components/chat/RoomPage'
import { useWorkspace } from '../../contexts/WorkspaceContext'

/** About a person, group or channel. `section` opens one part as its own page. */
export default function RoomRoute(): React.ReactElement {
  const { id, type, title, section } = useLocalSearchParams<{ id: string; type?: string; title?: string; section?: string }>()
  const { activeWorkspaceId } = useWorkspace()
  return <RoomPage key={`${activeWorkspaceId}:${id}`} conversationId={id} channel={type === 'channel'} title={title ?? ''} section={section} />
}
