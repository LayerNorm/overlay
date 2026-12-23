import React from 'react'
import { useLocalSearchParams } from 'expo-router'
import { ResourceDocumentScreen } from '../../components/knowledge/ResourceScreens'

/** Every file opens here, on a page of its own, wherever it was tapped. */
export default function FileRoute(): React.ReactElement {
  const { id } = useLocalSearchParams<{ id: string }>()
  return <ResourceDocumentScreen key={id} id={id} />
}
