import { withSpring, type WithSpringConfig } from 'react-native-reanimated'

/**
 * The app's motion, in Apple's terms: `response` is how quickly something gets there in seconds, and `damping` is 1
 * for no bounce. A movement that begins with a finger passes that finger's speed as `velocity`, so nothing jumps when
 * it lets go. Reanimated ends these at once when Reduce Motion is on.
 */
export function spring(response: number, damping = 1, velocity = 0): WithSpringConfig {
  'worklet'
  const speed = (2 * Math.PI) / response
  return { stiffness: speed * speed, damping: 2 * damping * speed, mass: 1, velocity }
}

/*
 * An animated style in a list row should return `{}` until something moves it. Reanimated puts every style that has a
 * transform on its list as soon as it mounts, and applies that whole list again to the page tree each time React
 * changes anything. A few hundred resting rows made opening a conversation wait more than a second.
 */

/** Every movement in the app uses one of these. */
export const MOTION = {
  /** Lists closing up or changing order. */
  glide: { response: 0.44, damping: 1 },
  /** A menu or card growing out of what was touched. */
  grow: { response: 0.32, damping: 0.84 },
  /** The same thing going back. */
  shrink: { response: 0.25, damping: 1 },
  /** Something let go of, settling where it belongs. */
  settle: { response: 0.36, damping: 0.82 },
  sheet: { response: 0.4, damping: 0.92 },
  /** New words and replies arriving. */
  arrive: { response: 0.38, damping: 0.9 },
} as const

export function move(to: number, kind: keyof typeof MOTION, velocity = 0, done?: (finished?: boolean) => void) {
  'worklet'
  const { response, damping } = MOTION[kind]
  return withSpring(to, spring(response, damping, velocity), done)
}

/** Where something thrown at `velocity` points a second would come to rest. */
export function project(velocity: number): number {
  'worklet'
  return ((velocity / 1000) * 0.994) / (1 - 0.994)
}

/** Follows a finger past an edge less and less, instead of stopping dead. */
export function rubberBand(over: number, size: number): number {
  'worklet'
  return (over * size * 0.55) / (size + 0.55 * Math.abs(over))
}
