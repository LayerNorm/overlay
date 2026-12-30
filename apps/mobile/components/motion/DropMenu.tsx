import React, { useEffect, useState } from 'react'
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'
import { Image } from 'expo-image'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { FullWindowOverlay } from 'react-native-screens'
import { scheduleOnRN } from 'react-native-worklets'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { move } from '../../lib/motion'
import { createStore } from '../../lib/store'
import { T } from '../shell/primitives'

const WIDTH = 300
type Close = (then?: () => void) => void
type Drop = { id: number; x: number; y: number; content: (close: Close) => React.ReactNode }
const drop = createStore<Drop | null>(null)
let nextId = 0

/** Opens a menu that grows down out of the name at the top of a page. `x` is the middle of what was tapped and `y` its top. */
export function openDropMenu(menu: Omit<Drop, 'id'>): void {
  hapticSelect()
  drop.set({ ...menu, id: ++nextId })
}

export function DropLayer() {
  const current = drop.use()
  if (!current) return null
  const menu = <Dropped key={current.id} drop={current} />
  return Platform.OS === 'ios' ? <FullWindowOverlay>{menu}</FullWindowOverlay> : menu
}

function Dropped({ drop: { id, x, y, content } }: { drop: Drop }) {
  const { isDark } = useTheme()
  const window = useWindowDimensions()
  const [closing, setClosing] = useState(false)
  const open = useSharedValue(0)
  useEffect(() => { open.set(move(1, 'grow')) }, [open])
  const done = () => { if (drop.get()?.id === id) drop.set(null) }
  const close: Close = (then) => {
    if (closing) return
    setClosing(true)
    open.set(move(0, 'shrink', 0, () => {
      'worklet'
      scheduleOnRN(done)
    }))
    then?.()
  }
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close()
      return true
    })
    return () => back.remove()
  })
  const shade = useAnimatedStyle(() => ({ opacity: open.get() }))
  const menu = useAnimatedStyle(() => ({
    opacity: Math.min(1, open.get() * 1.8),
    transform: [{ scale: 0.45 + 0.55 * open.get() }],
  }))
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={closing ? 'none' : 'auto'} accessibilityViewIsModal>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.1)' }, shade]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={() => close()} />
      </Animated.View>
      <Animated.View
        style={[{
          position: 'absolute', top: y, left: Math.max(12, Math.min(x - WIDTH / 2, window.width - WIDTH - 12)), width: WIDTH,
          borderRadius: 28, borderCurve: 'continuous', backgroundColor: isDark ? '#2a2a2f' : '#ffffff', transformOrigin: 'top center',
          boxShadow: isDark ? '0 16px 50px rgba(0,0,0,0.5)' : '0 16px 50px rgba(0,0,0,0.2)',
        }, menu]}
      >
        <View style={{ borderRadius: 28, borderCurve: 'continuous', overflow: 'hidden', padding: 8 }}>{content(close)}</View>
      </Animated.View>
    </View>
  )
}

/** A long list inside a menu scrolls on its own. */
export function DropList({ children }: { children: React.ReactNode }) {
  const { height } = useWindowDimensions()
  return <ScrollView style={{ maxHeight: height * 0.42 }} bounces={false}>{children}</ScrollView>
}

export function DropLine() {
  const { isDark } = useTheme()
  return <View style={{ height: StyleSheet.hairlineWidth, marginVertical: 6, marginHorizontal: 13, backgroundColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.12)' }} />
}

export function DropRow({ picture, icon, title, detail, strong = false, checked = false, trailing, onPress }: {
  picture?: React.ReactNode
  /** SF symbol. */
  icon?: string
  title: string
  detail?: string
  strong?: boolean
  checked?: boolean
  trailing?: React.ReactNode
  onPress?: () => void
}) {
  const { theme, isDark } = useTheme()
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={[title, detail].filter(Boolean).join(', ')}
      accessibilityState={{ selected: checked }}
      disabled={!onPress}
      onPress={onPress && (() => {
        hapticSelect()
        onPress()
      })}
      style={({ pressed }) => ({
        minHeight: picture ? 58 : 46, flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 13, paddingVertical: 6, borderRadius: 20,
        borderCurve: 'continuous', backgroundColor: pressed ? (isDark ? '#3b3b42' : '#ececef') : 'transparent',
      })}
    >
      {picture}
      {icon ? <Image alt="" source={`sf:${icon}`} style={{ width: 19, height: 19 }} contentFit="contain" tintColor={theme.foreground as string} /> : null}
      <View style={{ flex: 1 }}>
        <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 16, fontFamily: strong ? 'GeistSemibold' : 'Geist' }}>{title}</T>
        {detail ? <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13.5 }}>{detail}</T> : null}
      </View>
      {trailing}
      {checked ? <Image alt="" source="sf:checkmark" style={{ width: 14, height: 14 }} contentFit="contain" tintColor={theme.foreground as string} /> : null}
    </Pressable>
  )
}
