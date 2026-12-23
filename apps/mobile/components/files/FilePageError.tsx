import React from 'react'
import { View } from 'react-native'
import type { Theme } from '../../constants/theme'
import { Button, T } from '../shell/primitives'

/** Why a file's page has nothing on it, in the middle where the file would be. */
export function FilePageError({ text, onRetry, theme }: { text: string; onRetry?: () => void; theme: Theme }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, paddingHorizontal: 40, backgroundColor: theme.background }}>
      <T accessibilityRole={onRetry ? 'alert' : 'text'} style={{ color: theme.muted, fontSize: 16, lineHeight: 22, textAlign: 'center' }}>{text}</T>
      {onRetry ? <Button secondary theme={theme} onPress={onRetry}>Try again</Button> : null}
    </View>
  )
}
