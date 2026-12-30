import React, { createContext, use, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Modal, StyleSheet, View, useWindowDimensions } from 'react-native'
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { useTheme } from '../../hooks/useTheme'
import { move, project, rubberBand } from '../../lib/motion'

/** Dragged or thrown this far down, a sheet leaves. */
const LEAVES_AT = 120
/** A sheet that is asked to leave but stays, such as while it saves, goes back up after this. */
const STAYS_AFTER_MS = 90

const Sheet = createContext<{ y: SharedValue<number>; speed: SharedValue<number>; leave: () => void } | null>(null)

/**
 * Modal for bottom sheets: the shade fades in place while only the sheet slides up, and it can be dragged back down by
 * its `SheetGrip`. Children draw the sheet itself on a transparent background; the shade comes from here.
 */
export function SheetModal({ visible, onRequestClose, children }: {
  visible: boolean
  onRequestClose: () => void
  children: React.ReactNode
}): React.ReactElement {
  const { theme } = useTheme()
  const { height } = useWindowDimensions()
  const [mounted, setMounted] = useState(visible)
  const y = useSharedValue(height)
  const speed = useSharedValue(0)
  // Keep showing the last open content while the sheet slides away (callers
  // often render nothing once closed).
  const [held, setHeld] = useState<React.ReactNode>(children)
  const latest = useRef({ visible, onRequestClose })
  useLayoutEffect(() => {
    latest.current = { visible, onRequestClose }
    // Copying the open content is the point of this effect; it only runs while open.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (visible) setHeld(children)
  }, [visible, children, onRequestClose])
  // Mount as soon as it opens; unmount only after the closing animation.
  if (visible && !mounted) setMounted(true)

  useEffect(() => {
    if (visible) {
      // Opened again while it was still leaving, it turns around where it is.
      y.set(move(0, 'sheet'))
      return
    }
    const gone = () => { if (!latest.current.visible) setMounted(false) }
    y.set(move(height, 'shrink', speed.get(), (finished) => {
      'worklet'
      if (finished) scheduleOnRN(gone)
    }))
    speed.set(0)
  }, [visible, height, speed, y])

  const sheet = useMemo(() => ({
    y,
    speed,
    leave: () => {
      latest.current.onRequestClose()
      setTimeout(() => { if (latest.current.visible) y.set(move(0, 'settle')) }, STAYS_AFTER_MS)
    },
  }), [speed, y])
  const shade = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, 1 - y.get() / height)) }))
  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }))
  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onRequestClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: theme.overlayScrim }, shade]} />
        <Animated.View style={[{ flex: 1 }, slide]} pointerEvents={visible ? 'auto' : 'none'}>
          <Sheet value={sheet}>{visible ? children : held}</Sheet>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  )
}

/** The top of a sheet: the small bar, and whatever else should drag the sheet with it, such as its title. */
export function SheetGrip({ children }: { children?: React.ReactNode }) {
  const { theme } = useTheme()
  const sheet = use(Sheet)
  const drag = useMemo(() => {
    const pan = Gesture.Pan().activeOffsetY([-8, 8])
    if (!sheet) return pan.enabled(false)
    const { y, speed, leave } = sheet
    return pan
      .onUpdate((event) => { y.set(event.translationY > 0 ? event.translationY : rubberBand(event.translationY, 240)) })
      .onEnd((event) => {
        if (event.translationY + project(event.velocityY) > LEAVES_AT) {
          speed.set(event.velocityY)
          scheduleOnRN(leave)
        } else y.set(move(0, 'settle', event.velocityY))
      })
  }, [sheet])
  return (
    <GestureDetector gesture={drag}>
      <View collapsable={false}>
        <View style={{ alignSelf: 'center', marginTop: 7, marginBottom: 4, width: 38, height: 5, borderRadius: 3, backgroundColor: theme.mutedLight, opacity: 0.5 }} />
        {children}
      </View>
    </GestureDetector>
  )
}
