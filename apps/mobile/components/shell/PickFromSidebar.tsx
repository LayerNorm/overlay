import React from 'react'
import { ScrollView } from 'react-native'
import { useTheme } from '../../hooks/useTheme'
import { CreatureEmpty } from '../creatures/CreatureEmpty'

/** The Agents and Chats tabs on iPad: their list is in the sidebar, so the page only says to pick from it. */
export function PickFromSidebar() {
  const { theme } = useTheme()
  return (
    <ScrollView style={{ backgroundColor: theme.background }} contentContainerStyle={{ flexGrow: 1 }}>
      <CreatureEmpty title="Pick a conversation" detail="Your agents and chats are in the sidebar." shape="cloud" color="#94a3b8" />
    </ScrollView>
  )
}
