import { useEffect, useState } from 'react'
import { AccessibilityInfo, Animated, Easing } from 'react-native'
import { agentEyePosition } from '../lib/agentEyes'

const PERIOD_MS = 3500
const STEPS = Array.from({ length: 41 }, (_, index) => index / 40)

/**
 * Eyes that look around while an agent works, for a mark drawn `size` points wide. The movement runs entirely in the
 * native driver: drawing it through React sent the whole page through a commit 20 times a second, which could keep a
 * busy phone from doing anything else.
 */
export function useAgentEyes(looking: boolean, size: number, reducedMotion?: boolean) {
  const [systemReduced, setReduced] = useState(true)
  const [turn] = useState(() => new Animated.Value(0))
  useEffect(() => {
    let active = true
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (active) setReduced(value)
    })
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced)
    return () => {
      active = false
      subscription.remove()
    }
  }, [])
  const enabled = looking && !(reducedMotion ?? systemReduced)
  useEffect(() => {
    if (!enabled) return
    const loop = Animated.loop(Animated.timing(turn, {
      toValue: 1, duration: PERIOD_MS, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }))
    loop.start()
    return () => {
      loop.stop()
      turn.setValue(0)
    }
  }, [enabled, turn])
  // Positions are in hundredths of the mark's width.
  return turn.interpolate({ inputRange: STEPS, outputRange: STEPS.map((step) => (agentEyePosition(step * PERIOD_MS) * size) / 100) })
}
