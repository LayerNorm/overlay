import React from 'react'
import { TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import { useTheme } from '../../hooks/useTheme'

/** The app's one-line text field: a soft pill, with a symbol when it helps. */
export function Field({ symbol, ...input }: { symbol?: string } & React.ComponentProps<typeof TextInput>) {
  const { theme } = useTheme()
  return (
    <View style={{ height: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, borderRadius: 24, backgroundColor: theme.surfaceSubtle }}>
      {symbol ? <Image alt="" source={`sf:${symbol}`} style={{ width: 17, height: 17 }} contentFit="contain" tintColor={theme.muted as string} /> : null}
      <TextInput
        placeholderTextColor={theme.muted}
        textContentType="none"
        autoComplete="off"
        style={{ flex: 1, height: 48, fontFamily: 'Geist', fontSize: 17, color: theme.foreground }}
        {...input}
      />
    </View>
  )
}
