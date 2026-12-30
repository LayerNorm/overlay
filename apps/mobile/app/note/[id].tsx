import React from 'react'
import { useLocalSearchParams } from 'expo-router'
import { NewNoteScreen, ResourceDocumentScreen } from '../../components/knowledge/ResourceScreens'

export default function NoteRoute(): React.ReactElement {
  const { id, folder } = useLocalSearchParams<{ id: string; folder?: string }>()
  if (id === 'new') return <NewNoteScreen folder={folder} />
  return <ResourceDocumentScreen key={id} id={id} />
}
