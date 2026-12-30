import React from 'react'
import { Animated, StyleSheet, View } from 'react-native'
import { useAgentEyes } from '../../hooks/useAgentEyes'

/** A mark whose eyes are a layer of their own, so they can move without redrawing the rest. */
export function LookingAround({ size, reducedMotion, eyes, children }: { size: number; reducedMotion?: boolean; eyes: React.ReactNode; children: React.ReactNode }) {
  const x = useAgentEyes(true, size, reducedMotion)
  return (
    <View style={{ width: size, height: size }}>
      {children}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { transform: [{ translateX: x }] }]}>{eyes}</Animated.View>
    </View>
  )
}
