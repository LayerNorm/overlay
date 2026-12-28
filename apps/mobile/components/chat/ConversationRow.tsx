import React from 'react'
import { Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import { useTheme } from '../../hooks/useTheme'
import { listTimeLabel } from '../../lib/replyBubbles'
import { T } from '../shell/primitives'

export const ROW_AVATAR = 46

/** A round gray picture with a symbol, for a channel or a chat of your own. */
export function SymbolAvatar({ symbol, size = ROW_AVATAR }: { symbol: string; size?: number }) {
  const { theme } = useTheme()
  const icon = Math.round(size * 0.42)
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}>
      <Image alt="" source={`sf:${symbol}`} style={{ width: icon, height: icon }} contentFit="contain" tintColor={theme.muted as string} />
    </View>
  )
}

const TWO = [[0, 3], [21, 19]] as const
const THREE = [[13, 0], [0, 22], [23, 22]] as const

/** Two or three faces together, for a conversation with several people or agents. */
export function FaceCluster({ faces, size = ROW_AVATAR }: { faces: readonly React.ReactNode[]; size?: number }) {
  const scale = size / ROW_AVATAR
  const places = faces.length < 3 ? TWO : THREE
  return (
    <View style={{ width: size, height: size }}>
      {faces.slice(0, 3).map((face, index) => (
        <View key={index} style={{ position: 'absolute', left: places[index]![0] * scale, top: places[index]![1] * scale }}>{face}</View>
      ))}
    </View>
  )
}

/** One agent or conversation in a list: picture, name, what was last said, when, and how much of it is new. */
export function ConversationRow({ avatar, title, role, line, at, live = false, unread = 0, pinned = false, selected = false, onPress, onHold }: {
  avatar: React.ReactNode
  title: string
  /** What an agent is for, beside its name. */
  role?: string
  line: string
  at?: number
  /** Working right now. */
  live?: boolean
  unread?: number
  pinned?: boolean
  /** Open beside the list, on iPad. */
  selected?: boolean
  onPress: () => void
  onHold: () => void
}) {
  const { theme } = useTheme()
  const time = live ? 'Now' : at ? listTimeLabel(at) : ''
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, role, line, time, unread ? `${unread} unread` : '', pinned ? 'pinned' : ''].filter(Boolean).join(', ')}
      accessibilityHint="Hold for more"
      accessibilityState={{ selected }}
      onPress={onPress}
      onLongPress={onHold}
      delayLongPress={350}
      style={({ pressed }) => ({
        minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 11,
        backgroundColor: pressed || selected ? theme.surfaceSubtle : 'transparent',
      })}
    >
      {avatar}
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          {/* The name wins over the role tag, which gives way first. */}
          <T numberOfLines={1} style={{ ...(role ? { flexShrink: 0, maxWidth: '66%' } : { flexShrink: 1 }), color: theme.foreground, fontSize: 17, fontFamily: 'GeistMedium' }}>{title}</T>
          {role ? (
            <View style={{ flexShrink: 1, minWidth: 0, borderRadius: 7, paddingHorizontal: 7, paddingVertical: 2, backgroundColor: theme.surfaceSubtle }}>
              <T numberOfLines={1} style={{ color: theme.muted, fontSize: 12.5 }}>{role}</T>
            </View>
          ) : null}
          <View style={{ flex: 1 }} />
          {pinned ? <Image alt="" source="sf:pin.fill" style={{ width: 11, height: 11 }} contentFit="contain" tintColor={theme.mutedLight as string} /> : null}
          {time ? <T style={{ color: theme.mutedLight, fontSize: 13, fontVariant: ['tabular-nums'] }}>{time}</T> : null}
        </View>
        {line || unread ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 20 }}>
          <T numberOfLines={1} style={{ flex: 1, color: unread ? theme.foreground : theme.muted, fontSize: 15 }}>{line}</T>
          {unread ? (
            <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.foreground }}>
              <T style={{ fontSize: 12, fontFamily: 'GeistSemibold', color: theme.background, fontVariant: ['tabular-nums'] }}>{unread >= 20 ? '20+' : unread}</T>
            </View>
          ) : null}
        </View> : null}
      </View>
    </Pressable>
  )
}
