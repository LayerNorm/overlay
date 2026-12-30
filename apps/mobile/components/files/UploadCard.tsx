import React from 'react'
import { Pressable, View } from 'react-native'
import Animated, { FadeOut } from 'react-native-reanimated'
import { useTheme } from '../../hooks/useTheme'
import { T } from '../shell/primitives'
import { ProgressLine } from '../ui/ProgressLine'
import { dismissUpload, retryUpload, type Upload } from './uploads'

/** Files on their way up: how many have arrived, and what can be done about the ones that did not. */
export function UploadCard({ upload: { label, items } }: { upload: Upload }) {
  const { theme } = useTheme()
  const done = items.filter((item) => item.state === 'done').length
  const failed = items.filter((item) => item.state === 'failed')
  const stopped = done + failed.length === items.length
  const title = !stopped ? `Uploading ${label}` : failed.length ? (items.length === 1 ? `“${label}” did not upload` : `${failed.length} of ${items.length} files did not upload`) : `${label} uploaded`
  return (
    <Animated.View
      exiting={FadeOut.duration(200)} accessibilityLiveRegion="polite"
      style={{ marginHorizontal: 18, marginTop: 6, marginBottom: 10, padding: 16, gap: 11, borderRadius: 22, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <T numberOfLines={2} style={{ flex: 1, color: theme.foreground, fontFamily: 'GeistMedium', fontSize: 15.5, lineHeight: 21 }}>{title}</T>
        {items.length > 1 && !(stopped && failed.length) ? <T style={{ color: theme.muted, fontSize: 14 }}>{`${done} of ${items.length}`}</T> : null}
      </View>
      {stopped && failed.length ? (
        <>
          <T style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{failed[0]!.reason}</T>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {([['Try again', retryUpload], ['Dismiss', dismissUpload]] as const).map(([name, onPress]) => (
              <Pressable key={name} accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ height: 36, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 18, backgroundColor: name === 'Try again' ? theme.mainButton : theme.border, opacity: pressed ? 0.6 : 1 })}>
                <T style={{ color: name === 'Try again' ? theme.mainButtonText : theme.foreground, fontFamily: 'GeistMedium', fontSize: 15 }}>{name}</T>
              </Pressable>
            ))}
          </View>
        </>
      ) : <ProgressLine label={title} done={done} total={items.length} />}
    </Animated.View>
  )
}
