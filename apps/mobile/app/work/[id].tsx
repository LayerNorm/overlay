import React from 'react'
import { useLocalSearchParams } from 'expo-router'
import { WorkScreen } from '../../components/work/WorkScreen'

/** One task, from Work, search, a thread or a link. It opens over the page it was tapped on, so Back returns there. */
export default function WorkDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return <WorkScreen id={id} />
}
