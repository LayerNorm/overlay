import React from 'react'
import type { View } from 'react-native'
import Animated from 'react-native-reanimated'
import { LIST_GLIDE } from '../motion/transitions'

/** A message's box. In a conversation shorter than the screen, it glides up as something new arrives under it. */
export function GlidingBox({ glide, ...props }: React.ComponentProps<typeof View> & { glide: boolean }) {
  return <Animated.View {...props} layout={glide ? LIST_GLIDE : undefined} />
}
