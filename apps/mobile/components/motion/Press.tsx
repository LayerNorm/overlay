import React from 'react'
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { move } from '../../lib/motion'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

/** A button that gives a little the moment it is touched and springs back when let go. */
export function Press({ style, to = 0.96, onPressIn, onPressOut, ...props }: Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>
  /** How small it gets while held. */
  to?: number
}) {
  const scale = useSharedValue(1)
  const touched = useSharedValue(false)
  // Empty until it is touched. See `lib/motion.ts`.
  const pressed = useAnimatedStyle(() => (touched.get() ? { transform: [{ scale: scale.get() }] } : {}))
  return (
    <AnimatedPressable
      accessibilityRole="button"
      {...props}
      onPressIn={(event) => {
        touched.set(true)
        scale.set(move(to, 'shrink'))
        onPressIn?.(event)
      }}
      onPressOut={(event) => {
        scale.set(move(1, 'settle'))
        onPressOut?.(event)
      }}
      style={[style, pressed]}
    />
  )
}
