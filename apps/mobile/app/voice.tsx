import React from 'react'
import { Platform } from 'react-native'
import { Redirect } from 'expo-router'
import { VoiceScreen } from '../components/voice/VoiceScreen'

export default function VoiceTabScreen(): React.ReactElement {
  if (Platform.OS === 'android') return <Redirect href="/(tabs)/chats" />
  return <VoiceScreen />
}
