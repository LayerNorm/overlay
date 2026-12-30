import React, { useMemo } from 'react'
import { Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import { useTheme } from '../../hooks/useTheme'
import { listTimeLabel } from '../../lib/replyBubbles'
import { FlightRow } from '../motion/Flight'
import { HoldMenu, type MenuGroups } from '../motion/HoldMenu'
import { RollingLine } from '../motion/RollingLine'
import { T } from '../shell/primitives'
import { ConversationPeek, PEEK_HEIGHT } from './ConversationPeek'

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
export function ConversationRow({ id, avatar, picture, subtitle, peek, title, role, line, at, live = false, unread = 0, pinned = false, selected = false, onPress, actions }: {
  /** The conversation it opens. Its picture travels to the top of that page. */
  id?: string
  avatar: React.ReactNode
  /** The same picture at any size, for the page's name. */
  picture: React.ReactElement<{ size?: number }>
  /** Under the name on that page. */
  subtitle?: string
  /** Who is in it, so holding the row can show its last messages. */
  peek: Pick<React.ComponentProps<typeof ConversationPeek>, 'workspaceId' | 'me' | 'personal' | 'agent'>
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
  /** What holding it offers. */
  actions: () => MenuGroups
}) {
  const { theme } = useTheme()
  const time = live ? 'Now' : at ? listTimeLabel(at) : ''
  const flightTitle = useMemo(() => ({ title, subtitle, picture }), [picture, subtitle, title])
  return (
    <HoldMenu
      groups={actions}
      background={theme.background as string}
      peek={id ? { height: PEEK_HEIGHT, onPress, content: () => <ConversationPeek id={id} {...peek} title={title} picture={React.cloneElement(picture, { size: 30 })} /> } : undefined}
    >
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, role, line, time, unread ? `${unread} unread` : '', pinned ? 'pinned' : ''].filter(Boolean).join(', ')}
      accessibilityHint="Hold for more"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 11,
        backgroundColor: pressed || selected ? theme.surfaceSubtle : 'transparent',
      })}
    >
      <FlightRow id={id} size={ROW_AVATAR} title={flightTitle}>{avatar}</FlightRow>
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          {/* The name wins over the role tag, which gives way first. */}
          <T numberOfLines={1} style={{ ...(role ? { flexShrink: 0, maxWidth: '66%' } : { flexShrink: 1 }), color: theme.foreground, fontSize: 17, lineHeight: 22, fontFamily: 'GeistMedium' }}>{title}</T>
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
          <View style={{ flex: 1 }}><RollingLine text={line} quiet={!live} style={{ color: unread ? theme.foreground : theme.muted, fontSize: 15, lineHeight: 20 }} /></View>
          {unread ? (
            <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.foreground }}>
              <T style={{ fontSize: 12, fontFamily: 'GeistSemibold', color: theme.background, fontVariant: ['tabular-nums'] }}>{unread >= 20 ? '20+' : unread}</T>
            </View>
          ) : null}
        </View> : null}
      </View>
    </Pressable>
    </HoldMenu>
  )
}
