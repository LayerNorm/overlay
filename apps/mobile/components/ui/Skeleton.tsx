import React, { createContext, useContext, useEffect, useState } from 'react'
import { Animated, Easing, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import { useTheme } from '../../hooks/useTheme'

/**
 * Loading placeholders shaped like the content they stand in for. One shared
 * clock per skeleton group keeps every block pulsing in step. It runs in the
 * native driver, which leaves the page tree alone while the real content is
 * being built. Under Reduce Motion they hold still.
 */
const Pulse = createContext<Animated.AnimatedInterpolation<number> | undefined>(undefined)
const EASE = Easing.inOut(Easing.quad)

function SkeletonGroup({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion()
  const [pulse] = useState(() => new Animated.Value(0))
  const [opacity] = useState(() => pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }))
  useEffect(() => {
    if (reduced) return
    const half = (toValue: number) => Animated.timing(pulse, { toValue, duration: 900, easing: EASE, useNativeDriver: true, isInteraction: false })
    const loop = Animated.loop(Animated.sequence([half(1), half(0)]))
    loop.start()
    return () => loop.stop()
  }, [pulse, reduced])
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={style}
    >
      <Pulse.Provider value={opacity}>{children}</Pulse.Provider>
    </View>
  )
}

export function Skeleton({
  width = '100%',
  height = 14,
  radius = 7,
  style,
}: {
  width?: DimensionValue
  height?: DimensionValue
  radius?: number
  style?: StyleProp<ViewStyle>
}) {
  const { theme } = useTheme()
  const opacity = useContext(Pulse)
  return (
    <Animated.View
      style={[
        { width, height, borderRadius: radius, borderCurve: 'continuous', backgroundColor: theme.surfaceMuted },
        opacity === undefined ? null : { opacity },
        style,
      ]}
    />
  )
}

/** Varied widths so the placeholder reads as text, not a grid. */
const WIDTHS: DimensionValue[] = ['72%', '54%', '86%', '63%', '78%', '48%']

/** Title lines for a list (threads, chats, files). */
export function SkeletonRows({ rows = 6, avatar = false }: { rows?: number; avatar?: boolean }) {
  return (
    <SkeletonGroup style={{ gap: 18 }}>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {avatar ? <Skeleton width={32} height={32} radius={16} /> : null}
          <View style={{ flex: 1, gap: 7 }}>
            <Skeleton width={WIDTHS[index % WIDTHS.length]} height={13} />
            {avatar ? <Skeleton width="38%" height={10} radius={5} /> : null}
          </View>
        </View>
      ))}
    </SkeletonGroup>
  )
}

/** A conversation loading: your message on the right, a reply of a few lines on the left, twice. */
export function TranscriptSkeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <SkeletonGroup style={[{ flex: 1, justifyContent: 'flex-end', paddingHorizontal: 20, paddingBottom: 24, gap: 26 }, style]}>
      {[0, 1].map((turn) => (
        <View key={turn} style={{ gap: 14 }}>
          <Skeleton width={turn ? '46%' : '62%'} height={40} radius={20} style={{ alignSelf: 'flex-end' }} />
          <View style={{ gap: 9 }}>
            <Skeleton width="34%" height={11} radius={5} />
            <Skeleton width="92%" />
            <Skeleton width="84%" />
            <Skeleton width={turn ? '58%' : '70%'} />
          </View>
        </View>
      ))}
    </SkeletonGroup>
  )
}

/** The Work list loading: a status label, then task rows with the same ring, gutters and height as a loaded task. */
export function WorkListSkeleton({ rows = 6 }: { rows?: number }) {
  const { theme } = useTheme()
  return (
    <SkeletonGroup>
      <View style={{ paddingHorizontal: 18, paddingTop: 20, paddingBottom: 8, height: 44, justifyContent: 'flex-end' }}>
        <Skeleton width={64} height={11} radius={5} />
      </View>
      {Array.from({ length: rows }, (_, index) => (
        <View key={index} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 14 }}>
          <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: theme.surfaceMuted }} />
          <View style={{ flex: 1 }}>
            <Skeleton width={WIDTHS[index % WIDTHS.length]} height={13} />
          </View>
          {/* The assignee circle's room, which sets a loaded row's height. */}
          <View style={{ width: 24, height: 24 }} />
        </View>
      ))}
    </SkeletonGroup>
  )
}

/** Cards in a list (agents directory, work items). */
export function CardSkeleton({ cards = 4 }: { cards?: number }) {
  return (
    <SkeletonGroup style={{ gap: 12 }}>
      {Array.from({ length: cards }, (_, index) => (
        <View key={index} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 }}>
          <Skeleton width={44} height={44} radius={22} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton width={WIDTHS[(index + 2) % WIDTHS.length]} height={14} />
            <Skeleton width="44%" height={11} radius={5} />
          </View>
        </View>
      ))}
    </SkeletonGroup>
  )
}

/** Square tiles (generated outputs, images). */
export function GridSkeleton({ tiles = 9, columns = 3 }: { tiles?: number; columns?: number }) {
  return (
    <SkeletonGroup style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 6 }}>
      {Array.from({ length: tiles }, (_, index) => (
        <Skeleton key={index} width={`${100 / columns - 1.2}%`} height="auto" radius={8} style={{ aspectRatio: 1 }} />
      ))}
    </SkeletonGroup>
  )
}

/** A settings page loading: inset grouped rows like the native form. */
export function GroupedListSkeleton({ sections = 2, rows = 4 }: { sections?: number; rows?: number }) {
  const { theme } = useTheme()
  return (
    <SkeletonGroup style={{ gap: 26 }}>
      {Array.from({ length: sections }, (_, section) => (
        <View key={section} style={{ gap: 8 }}>
          <Skeleton width="30%" height={10} radius={5} style={{ marginLeft: 16 }} />
          <View style={{ borderRadius: 18, borderCurve: 'continuous', backgroundColor: theme.surface, paddingHorizontal: 16 }}>
            {Array.from({ length: rows }, (_, row) => (
              <View key={row} style={{ height: 50, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Skeleton width={22} height={22} radius={6} />
                <Skeleton width={WIDTHS[(row + section) % WIDTHS.length]} height={13} style={{ flexShrink: 1 }} />
              </View>
            ))}
          </View>
        </View>
      ))}
    </SkeletonGroup>
  )
}
