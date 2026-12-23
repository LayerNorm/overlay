import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import type { WorkspaceAgentCreatureShape } from '@overlay/workspace-contracts'
import { useTheme } from '../../hooks/useTheme'
import { CREATURE_COLORS, CREATURE_SHAPES } from '../../lib/agentCreature'
import { hapticSelect } from '../../lib/haptics'
import { AgentAvatar } from '../shell/AgentAvatar'

const half = <Item,>(items: readonly Item[]) => [items.slice(0, Math.ceil(items.length / 2)), items.slice(Math.ceil(items.length / 2))]

/** An agent's color and shape, picked by looking at them. */
export function LookPicker({ shape, color, onShape, onColor }: {
  shape: string
  color: string
  onShape: (shape: WorkspaceAgentCreatureShape) => void
  onColor: (color: string) => void
}) {
  const { theme, isDark } = useTheme()
  const ring = (selected: boolean) => ({ borderWidth: 2, borderColor: selected ? theme.foreground : 'transparent', alignItems: 'center', justifyContent: 'center' } as const)
  return (
    <View style={{ paddingHorizontal: 12, paddingVertical: 14, gap: 12 }}>
      <View style={{ gap: 4 }}>
        {half(CREATURE_COLORS).map((row, index) => (
          <View key={index} style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
            {row.map((option) => (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityLabel={`Color ${option}`}
                accessibilityState={{ selected: option === color }}
                onPress={() => { hapticSelect(); onColor(option) }}
                style={{ width: 44, height: 44, borderRadius: 22, ...ring(option === color) }}
              >
                <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: option, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border }} />
              </Pressable>
            ))}
          </View>
        ))}
      </View>
      <View style={{ height: StyleSheet.hairlineWidth, marginHorizontal: 4, backgroundColor: theme.border }} />
      <View style={{ gap: 4 }}>
        {half(CREATURE_SHAPES).map((row, index) => (
          <View key={index} style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
            {row.map((option) => (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityLabel={`${option} shape`}
                accessibilityState={{ selected: option === shape }}
                onPress={() => { hapticSelect(); onShape(option) }}
                style={{ width: 48, height: 48, borderRadius: 24, ...ring(option === shape) }}
              >
                <AgentAvatar agent={{ name: option, avatarShape: option, avatarColor: color }} dark={isDark} foreground={theme.foreground} size={32} />
              </Pressable>
            ))}
          </View>
        ))}
      </View>
    </View>
  )
}
