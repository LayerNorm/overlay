import React, { useEffect } from 'react'
import { AccessibilityInfo, Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { hapticSelect } from '../../lib/haptics'
import { move, project, rubberBand } from '../../lib/motion'
import { createStore } from '../../lib/store'
import { T } from '../shell/primitives'

const SHOW_MS = 3_600
/** Time to notice a slip and reach Undo. */
export const UNDO_MS = 5_000
/** A screen reader needs time to say it and reach Undo. */
const SHOW_READER_MS = 10_000

type Toast = { id: number; text: string; icon?: string; undo?: () => void; bottom?: number }
const toast = createStore<Toast | null>(null)
let nextId = 0

/** Says what just happened at the bottom of the screen, with Undo when it can be taken back. */
export function showToast(next: Omit<Toast, 'id'>): void {
  toast.set({ ...next, id: ++nextId })
  AccessibilityInfo.announceForAccessibility(next.text)
}

export function ToastLayer() {
  const current = toast.use()
  return current ? <ToastPill key={current.id} toast={current} /> : null
}

function ToastPill({ toast: { id, text, icon, undo, bottom = 74 } }: { toast: Toast }) {
  const insets = useSafeAreaInsets()
  const shown = useSharedValue(0)
  const drag = useSharedValue(0)
  useEffect(() => {
    const close = () => { if (toast.get()?.id === id) toast.set(null) }
    shown.set(move(1, 'settle'))
    let timer: ReturnType<typeof setTimeout> | undefined
    let active = true
    void AccessibilityInfo.isScreenReaderEnabled().catch(() => false).then((reader) => {
      if (!active) return
      timer = setTimeout(() => shown.set(move(0, 'shrink', 0, () => {
        'worklet'
        scheduleOnRN(close)
      })), reader ? SHOW_READER_MS : undo ? UNDO_MS : SHOW_MS)
    })
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id, shown, undo])
  const gone = () => { if (toast.get()?.id === id) toast.set(null) }
  const pan = Gesture.Pan()
    .activeOffsetY([-8, 8])
    .onUpdate((event) => drag.set(event.translationY > 0 ? event.translationY : rubberBand(event.translationY, 90)))
    .onEnd((event) => {
      if (event.translationY + project(event.velocityY) > 40) {
        shown.set(move(0, 'shrink', 0, () => {
          'worklet'
          scheduleOnRN(gone)
        }))
      } else drag.set(move(0, 'settle', event.velocityY))
    })
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, shown.get() * 1.4),
    transform: [{ translateY: (1 - shown.get()) * 60 + drag.get() }, { scale: 0.92 + 0.08 * shown.get() }],
  }))
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 16, right: 16, bottom: insets.bottom + bottom, alignItems: 'center' }}>
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[{
            maxWidth: 420, minHeight: 48, borderRadius: 24, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', gap: 10,
            paddingLeft: 18, paddingRight: undo ? 6 : 18, backgroundColor: '#2c2c30', boxShadow: '0 8px 28px rgba(0,0,0,0.28)',
          }, style]}
        >
          {icon ? <Image alt="" source={`sf:${icon}`} style={{ width: 17, height: 17 }} contentFit="contain" tintColor="#f5f5f5" /> : null}
          <T numberOfLines={1} style={{ flexShrink: 1, color: '#f5f5f5', fontSize: 15 }}>{text}</T>
          {undo ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Undo"
              hitSlop={8}
              onPress={() => {
                hapticSelect()
                gone()
                undo()
              }}
              style={({ pressed }) => ({ height: 36, borderRadius: 18, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: pressed ? '#55555d' : '#45454c' })}
            >
              <T style={{ color: '#ffffff', fontSize: 15, fontFamily: 'GeistMedium' }}>Undo</T>
            </Pressable>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  )
}
