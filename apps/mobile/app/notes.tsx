import React from 'react'
import { Redirect } from 'expo-router'

/** Notes live in Files. Old links to the list of notes open there. */
export default function NotesRoute(): React.ReactElement {
  return <Redirect href="/(tabs)/files" />
}
