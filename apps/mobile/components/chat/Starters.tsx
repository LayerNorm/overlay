import React from 'react'
import { Pressable, View } from 'react-native'
import type { Theme } from '../../constants/theme'
import { hapticSelect } from '../../lib/haptics'
import { T } from '../shell/primitives'

/** First messages to start from. Tapping one puts it in the box, so nothing is sent by surprise. */
export function Starters({ texts, theme, onPick }: { texts: readonly string[]; theme: Theme; onPick: (text: string) => void }) {
  return (
    <View style={{ alignItems: 'flex-end', gap: 8 }}>
      {texts.map((text) => (
        <Pressable
          key={text}
          accessibilityRole="button"
          accessibilityLabel={text}
          onPress={() => { hapticSelect(); onPick(text) }}
          style={({ pressed }) => ({ borderRadius: 21, borderWidth: 1, borderColor: theme.border, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: pressed ? theme.surfaceSubtle : 'transparent' })}
        >
          <T style={{ color: theme.foreground, fontSize: 16, lineHeight: 21 }}>{text}</T>
        </Pressable>
      ))}
    </View>
  )
}
