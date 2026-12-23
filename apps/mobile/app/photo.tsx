import React from 'react'
import { Stack, useLocalSearchParams } from 'expo-router'
import { OpenedItemPage } from '../components/files/OpenedItemPage'

/** A photo or file that is only in a message, so it has no page in Files. Opened with `openItem`. */
export default function PhotoRoute(): React.ReactElement {
  const { item } = useLocalSearchParams<{ item: string }>()
  return (
    <>
      <Stack.Screen options={{ title: '' }} />
      <OpenedItemPage item={item} />
    </>
  )
}
