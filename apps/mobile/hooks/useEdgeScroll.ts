import { scrollTo, useFrameCallback, useSharedValue, type AnimatedRef, type SharedValue } from 'react-native-reanimated'
import { useEffect } from 'react'
import type Animated from 'react-native-reanimated'

/** How close to an edge starts the scrolling, and the fastest it goes, in points a second. */
const NEAR = 56
const FASTEST = 620

/**
 * Scrolls a list on its own while something is dragged near one of its ends. `finger` is where the drag is along the
 * scrolling direction, measured from the start of the visible part, and `size` is how much of it is visible.
 */
export function useEdgeScroll({ list, offset, end, finger, size, horizontal = false, active }: {
  list: AnimatedRef<Animated.ScrollView>
  offset: SharedValue<number>
  /** The furthest it can scroll. */
  end: SharedValue<number>
  finger: SharedValue<number>
  size: number
  horizontal?: boolean
  active: boolean
}) {
  // The list reports where it is a frame late, so the place it is going is kept here.
  const target = useSharedValue<number | null>(null)
  const { setActive } = useFrameCallback(({ timeSincePreviousFrame }) => {
    const at = finger.get()
    const near = at < NEAR ? (at - NEAR) / NEAR : at > size - NEAR ? (at - size + NEAR) / NEAR : 0
    if (!near) {
      target.set(null)
      return
    }
    const from = target.get() ?? offset.get()
    const step = Math.max(-1, Math.min(1, near)) * FASTEST * ((timeSincePreviousFrame ?? 16) / 1000)
    // Never further back than it already is: a page under a large title starts before zero.
    const to = Math.max(Math.min(0, offset.get()), Math.min(end.get(), from + step))
    if (to === from) return
    target.set(to)
    scrollTo(list, horizontal ? to : 0, horizontal ? 0 : to, false)
  }, false)
  useEffect(() => {
    target.set(null)
    setActive(active)
    return () => setActive(false)
  }, [active, setActive, target])
}
