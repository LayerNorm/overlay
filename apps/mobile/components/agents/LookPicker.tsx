import React, { useEffect, useRef } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated'
import type { WorkspaceAgentCreatureShape } from '@overlay/workspace-contracts'
import { ColorPicker, Host } from '@expo/ui/swift-ui'
import { labelsHidden } from '@expo/ui/swift-ui/modifiers'
import { useTheme } from '../../hooks/useTheme'
import { CREATURE_COLORS, CREATURE_SHAPES } from '../../lib/agentCreature'
import { hapticSelect } from '../../lib/haptics'
import { spring } from '../../lib/motion'
import { AgentAvatar, type AgentAvatarIdentity } from '../shell/AgentAvatar'

/** The creature being dressed: its eyes move, and it bounces into each new shape or color. */
export function LiveCreature({ agent, size }: { agent: AgentAvatarIdentity; size: number }) {
  const { theme, isDark } = useTheme()
  const look = `${agent.avatarShape} ${agent.avatarColor}`
  const last = useRef(look)
  const scale = useSharedValue(1)
  useEffect(() => {
    if (last.current === look) return
    last.current = look
    scale.set(withSequence(withTiming(0.8, { duration: 0 }), withSpring(1, spring(0.34, 0.5))))
  }, [look, scale])
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }))
  return (
    <Animated.View style={style}>
      <AgentAvatar agent={agent} dark={isDark} foreground={theme.foreground} size={size} working />
    </Animated.View>
  )
}

/** An agent's shape and color, picked by looking at them. */
export function LookPicker({ shape, color, onShape, onColor }: {
  shape: string
  color: string
  onShape: (shape: WorkspaceAgentCreatureShape) => void
  onColor: (color: string) => void
}) {
  const { theme, isDark } = useTheme()
  // Dragging across the color wheel reports every color on the way; only the one it rests on is kept.
  const resting = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (resting.current) clearTimeout(resting.current) }, [])
  const pickAny = (value: string) => {
    const next = value.slice(0, 7).toLowerCase()
    if (resting.current) clearTimeout(resting.current)
    if (!/^#[0-9a-f]{6}$/.test(next) || next === color.toLowerCase()) return
    resting.current = setTimeout(() => onColor(next), 250)
  }
  const own = !CREATURE_COLORS.some((option) => option.toLowerCase() === color.toLowerCase())
  return (
    <View style={{ padding: 12, gap: 14 }}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Shape" style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {CREATURE_SHAPES.map((option) => {
          const chosen = option === shape
          return (
            <Pressable
              key={option}
              accessibilityRole="radio"
              accessibilityLabel={option}
              accessibilityState={{ checked: chosen }}
              onPress={() => { hapticSelect(); onShape(option) }}
              style={{ width: '25%', height: 66, borderRadius: 18, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: chosen ? theme.border : 'transparent' }}
            >
              <AgentAvatar agent={{ name: option, avatarShape: option, avatarColor: chosen ? color : '#a1a1aa' }} dark={isDark} foreground={theme.foreground} size={42} />
            </Pressable>
          )
        })}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Color" style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}>
        {CREATURE_COLORS.map((option) => {
          const chosen = option === color
          return (
            <Pressable
              key={option}
              accessibilityRole="radio"
              accessibilityLabel={`Color ${option}`}
              accessibilityState={{ checked: chosen }}
              onPress={() => { hapticSelect(); onColor(option) }}
              style={{ width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderColor: chosen ? theme.foreground : 'transparent', alignItems: 'center', justifyContent: 'center' }}
            >
              <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: option, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border }} />
            </Pressable>
          )
        })}
        <View accessibilityLabel="Any color" style={{ width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderColor: own ? theme.foreground : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
          <Host matchContents colorScheme={isDark ? 'dark' : 'light'}>
            <ColorPicker label="Any color" selection={color} supportsOpacity={false} onSelectionChange={pickAny} modifiers={[labelsHidden()]} />
          </Host>
        </View>
      </View>
    </View>
  )
}
