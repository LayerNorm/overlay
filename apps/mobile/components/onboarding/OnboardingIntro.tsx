import React, { useEffect } from 'react'
import { AccessibilityInfo, View } from 'react-native'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { useTheme } from '../../hooks/useTheme'
import { BrandWordmark } from '../shell/Brand'
import { T } from '../shell/primitives'

/** A short welcome before setup's first question, as on the web; skipped when Reduce Motion is on. */
export function OnboardingIntro({ onDone }: { onDone: () => void }): React.ReactElement {
  const { theme } = useTheme()
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let active = true
    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduced) => {
        if (!active) return
        if (reduced) onDone()
        else timer = setTimeout(onDone, 1900)
      })
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [onDone])
  return (
    <Animated.View
      exiting={FadeOut.duration(320)}
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 10, backgroundColor: theme.background }}
    >
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, paddingBottom: 80 }}>
        <Animated.View entering={FadeIn.duration(700)}>
          <BrandWordmark color={theme.foreground} size={40} />
        </Animated.View>
        <Animated.View entering={FadeIn.delay(600).duration(600)}>
          <T style={{ color: theme.muted }}>Your AI Chief of Staff.</T>
        </Animated.View>
      </View>
    </Animated.View>
  )
}
