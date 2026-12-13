import React from 'react'
import { useTheme } from '../../../hooks/useTheme'
import { Stack } from 'expo-router'
import { useNativeHeaderOptions, useTabRootOptions } from '../../../components/navigation/nativeHeader'

export const unstable_settings = { initialRouteName: 'index' }

export default function AgentsLayout(): React.ReactElement {
  const { theme } = useTheme()
  return (
    <Stack screenOptions={useNativeHeaderOptions()}>
      <Stack.Screen name="index" options={{
        ...useTabRootOptions('Agents'),
        headerTransparent: false,
        headerStyle: { backgroundColor: theme.background },
        scrollEdgeEffects: { top: 'hidden' },
      }} />
    </Stack>
  )
}
