import { Easing, FadeIn, FadeOut, LinearTransition, withTiming, type EntryExitAnimationFunction } from 'react-native-reanimated'
import { MOTION, move } from '../../lib/motion'

const glideSpeed = (2 * Math.PI) / MOTION.glide.response

/** Rows glide to their new places when a list changes. */
export const LIST_GLIDE = LinearTransition.springify().mass(1).stiffness(glideSpeed ** 2).damping(2 * glideSpeed)
export const APPEAR = FadeIn.duration(180)
export const LEAVE = FadeOut.duration(140)

/** Something new rising into place. */
export const RISE: EntryExitAnimationFunction = () => {
  'worklet'
  return {
    initialValues: { opacity: 0, transform: [{ translateY: 12 }, { scale: 0.98 }] },
    animations: {
      opacity: withTiming(1, { duration: 180 }),
      transform: [{ translateY: move(0, 'arrive') }, { scale: move(1, 'arrive') }],
    },
  }
}

/** The next line of a rolling label comes up from below as the last one leaves above. */
export const ROLL_IN: EntryExitAnimationFunction = () => {
  'worklet'
  return {
    initialValues: { opacity: 0, transform: [{ translateY: 15 }] },
    animations: { opacity: withTiming(1, { duration: 220 }), transform: [{ translateY: move(0, 'arrive') }] },
  }
}
export const ROLL_OUT: EntryExitAnimationFunction = () => {
  'worklet'
  const timing = { duration: 190, easing: Easing.bezier(0.23, 1, 0.32, 1) }
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: { opacity: withTiming(0, timing), transform: [{ translateY: withTiming(-13, timing) }] },
  }
}
