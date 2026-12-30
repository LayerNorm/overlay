import React, { useEffect } from 'react'
import { AccessibilityInfo, Pressable, View } from 'react-native'
import { usePathname, useRouter } from 'expo-router'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { useTheme } from '../../hooks/useTheme'
import { hapticNotify } from '../../lib/haptics'
import { move, project, rubberBand } from '../../lib/motion'
import { createStore } from '../../lib/store'
import { T } from '../shell/primitives'

const SHOW_MS = 4_600
type Banner = { conversationId: string; name: string; line: string; picture: React.ReactNode }
const banner = createStore<(Banner & { id: number }) | null>(null)
let nextId = 0

/** An agent finished in a conversation that isn't open: it drops in from the top, and a tap goes there. */
export function announceFinished(next: Banner): void {
  banner.set({ ...next, id: ++nextId })
}

export function FinishedBanner() {
  const current = banner.use()
  const pathname = usePathname()
  // Someone already reading the conversation sees the reply itself.
  if (!current || pathname.endsWith(`/${current.conversationId}`)) return null
  return <BannerCard key={current.id} banner={current} />
}

function BannerCard({ banner: { conversationId, name, line, picture } }: { banner: Banner }) {
  const { theme, isDark } = useTheme()
  const { top } = useSafeAreaInsets()
  const router = useRouter()
  const shown = useSharedValue(0)
  const drag = useSharedValue(0)
  const gone = () => banner.set(null)
  useEffect(() => {
    hapticNotify()
    AccessibilityInfo.announceForAccessibility(`${name} finished. ${line}`)
    shown.set(move(1, 'settle'))
    const timer = setTimeout(() => shown.set(move(0, 'settle', 0, () => {
      'worklet'
      scheduleOnRN(gone)
    })), SHOW_MS)
    return () => clearTimeout(timer)
  }, [line, name, shown])
  const pan = Gesture.Pan()
    .activeOffsetY([-6, 6])
    .onUpdate((event) => drag.set(event.translationY < 0 ? event.translationY : rubberBand(event.translationY, 80)))
    .onEnd((event) => {
      if (event.translationY + project(event.velocityY) < -30) {
        shown.set(move(0, 'settle', 0, () => {
          'worklet'
          scheduleOnRN(gone)
        }))
      } else drag.set(move(0, 'settle', event.velocityY))
    })
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: (shown.get() - 1) * 150 + drag.get() }] }))
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 10, right: 10, top: top + 4, alignItems: 'center' }}>
      <GestureDetector gesture={pan}>
        <Animated.View style={[{ width: '100%', maxWidth: 460, borderRadius: 26, borderCurve: 'continuous', backgroundColor: isDark ? '#2a2a2f' : '#ffffff', boxShadow: '0 10px 34px rgba(0,0,0,0.2)' }, style]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name} finished. ${line}`}
            onPress={() => {
              gone()
              router.push({ pathname: '/dm/[id]', params: { id: conversationId } })
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 13, paddingRight: 18 }}
          >
            {picture}
            <View style={{ flex: 1, gap: 2 }}>
              <T style={{ color: theme.foreground, fontSize: 15.5, fontFamily: 'GeistMedium' }}>{name}</T>
              <T numberOfLines={2} style={{ color: theme.muted, fontSize: 14.5, lineHeight: 19 }}>{line}</T>
            </View>
          </Pressable>
        </Animated.View>
      </GestureDetector>
    </View>
  )
}
