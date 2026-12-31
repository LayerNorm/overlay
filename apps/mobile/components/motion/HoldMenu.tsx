import React, { useEffect, useRef, useState } from 'react'
import { BackHandler, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native'
import { BlurView } from 'expo-blur'
import { Image } from 'expo-image'
import { ImpactFeedbackStyle } from 'expo-haptics'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  interpolateColor, makeMutable, useAnimatedReaction, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming, type SharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { FullWindowOverlay } from 'react-native-screens'
import { scheduleOnRN } from 'react-native-worklets'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact, hapticSelect } from '../../lib/haptics'
import { move } from '../../lib/motion'
import { createStore } from '../../lib/store'
import { T } from '../shell/primitives'

export type MenuAction = {
  label: string
  /** SF symbol. */
  icon: string
  destructive?: boolean
  onPress: () => void
}
export type MenuGroups = readonly (readonly MenuAction[])[]

const HOLD_MS = 340
const MENU_WIDTH = 252
const ROW = 46
const GAP = 8
const EDGE = 12
const REACTIONS = ['👍', '❤️', '😂', '🎉', '👀']
const MORE_REACTIONS = ['✅', '🙏', '⭐', '🔥', '👏', '😊', '😮', '😢', '🤔', '💯', '🙌', '👋', '🚀', '💡', '☕️', '👎', '❌', '⏰']
const REACTION_BAR = 52
/** Far from every menu, including the room around it. */
const NOWHERE = -10_000

type Rect = { x: number; y: number; width: number; height: number }
type Held = {
  id: number
  rect: Rect
  content: React.ReactNode
  groups: MenuGroups
  align: 'left' | 'right'
  radius: number
  background?: string
  onReact?: (emoji: string) => void
  peek?: { height: number; onPress: () => void }
  /** Where the finger is on the page once it has moved, or `NOWHERE`. */
  finger: { x: SharedValue<number>; y: SharedValue<number>; up: SharedValue<number> }
}
const held = createStore<Held | null>(null)
let nextId = 0

/**
 * Hold to lift something off the page with its actions beside it. The finger can slide straight onto an action and let
 * go there, or lift and tap one. Everything on the page dims behind it.
 */
export function HoldMenu({ groups, onReact, align = 'left', radius = 0, background, peek, disabled = false, style, children }: {
  /** Read when it opens, so they are always up to date. */
  groups: () => MenuGroups
  onReact?: (emoji: string) => void
  /** Which edge the menu lines up with. */
  align?: 'left' | 'right'
  radius?: number
  /** Behind the lifted copy, for something that has no color of its own. */
  background?: string
  /** A larger look at what is held, which it grows into. Tapping it opens it. */
  peek?: { height: number; content: () => React.ReactNode; onPress: () => void }
  disabled?: boolean
  style?: React.ComponentProps<typeof View>['style']
  children: React.ReactNode
}) {
  const view = useRef<View>(null)
  // Measured while pressed in it would come out smaller, and its text would wrap differently.
  const full = useRef({ width: 0, height: 0 })
  const x = useSharedValue(NOWHERE)
  const y = useSharedValue(NOWHERE)
  const up = useSharedValue(0)
  const press = useSharedValue(1)
  const touched = useSharedValue(false)
  const [lifted, setLifted] = useState<number | null>(null)
  const away = held.use((value) => value !== null && value.id === lifted)
  const open = () => {
    const actions = groups().filter((group) => group.length)
    if (!actions.length && !onReact) return
    view.current?.measureInWindow((left, top, shownWidth, shownHeight) => {
      const { width, height } = full.current
      if (!width || !height) return
      const rect = { x: left + (shownWidth - width) / 2, y: top + (shownHeight - height) / 2, width, height }
      hapticImpact(ImpactFeedbackStyle.Medium)
      const id = ++nextId
      setLifted(id)
      held.set({ id, rect, content: peek ? peek.content() : children, peek: peek && { height: peek.height, onPress: peek.onPress }, groups: actions, align, radius, background, onReact, finger: { x, y, up } })
    })
  }
  const hold = Gesture.Pan()
    .enabled(!disabled)
    .activateAfterLongPress(HOLD_MS)
    // Moving 10 points means scrolling. Without this, landing on exactly 10 opens the menu at once.
    .minDistance(20)
    .onBegin(() => {
      touched.set(true)
      press.set(withDelay(110, withTiming(0.975, { duration: 230 })))
    })
    .onStart((event) => {
      x.set(NOWHERE)
      y.set(event.absoluteY)
      scheduleOnRN(open)
    })
    .onUpdate((event) => {
      // Holding still isn't choosing: the finger has to go somewhere first.
      if (x.get() === NOWHERE && Math.abs(event.translationX) + Math.abs(event.translationY) < 12) return
      x.set(event.absoluteX)
      y.set(event.absoluteY)
    })
    .onFinalize(() => {
      press.set(move(1, 'settle'))
      up.set(up.get() + 1)
    })
  // Empty until it is touched. See `lib/motion.ts`.
  const pressed = useAnimatedStyle(() => (touched.get() ? { transform: [{ scale: press.get() }] } : {}))
  const accessible = disabled ? [] : groups().flat()
  return (
    <GestureDetector gesture={hold}>
      <Animated.View
        ref={view as never}
        collapsable={false}
        onLayout={(event) => { full.current = event.nativeEvent.layout }}
        accessibilityActions={accessible.map((action) => ({ name: action.label, label: action.label }))}
        onAccessibilityAction={(event) => accessible.find((action) => action.label === event.nativeEvent.actionName)?.onPress()}
        style={[style, pressed, away ? { opacity: 0 } : null]}
      >
        {children}
      </Animated.View>
    </GestureDetector>
  )
}

const NO_FINGER = { x: makeMutable(-1), y: makeMutable(-1), up: makeMutable(0) }

/** The same menu for something this app doesn't draw itself, such as a message in a web view, beside a point on the screen. */
export function openMenuAt(at: { x: number; y: number }, groups: MenuGroups, align: 'left' | 'right' = 'left'): void {
  const actions = groups.filter((group) => group.length)
  if (!actions.length) return
  hapticImpact(ImpactFeedbackStyle.Medium)
  held.set({ id: ++nextId, rect: { ...at, width: 1, height: 1 }, content: null, groups: actions, align, radius: 0, finger: NO_FINGER })
}

/** Draws what is held over the whole window, including the bars. */
export function HoldLayer() {
  const current = held.use()
  if (!current) return null
  const lifted = <Lifted key={current.id} held={current} />
  return Platform.OS === 'ios' ? <FullWindowOverlay>{lifted}</FullWindowOverlay> : lifted
}

function Lifted({ held: { id, rect, content, groups, align, radius, background, onReact, peek, finger } }: { held: Held }) {
  const { theme, isDark } = useTheme()
  const window = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const reduced = useReducedMotion()
  const [closing, setClosing] = useState(false)
  const [more, setMore] = useState(false)
  const open = useSharedValue(0)
  const over = useSharedValue(-1)
  const actions = groups.flat()

  const top = Math.max(insets.top, 20) + EDGE
  const bottom = window.height - Math.max(insets.bottom, 12) - EDGE
  const menuHeight = actions.length ? actions.length * ROW + (groups.length - 1) * 8 : 0
  const above = onReact ? REACTION_BAR + GAP : 0
  // A long message shows its beginning, so its actions always fit on the screen.
  const shownHeight = Math.min(peek?.height ?? rect.height, Math.max(80, bottom - top - menuHeight - GAP - above))
  const y = Math.max(top + above, Math.min(rect.y, bottom - menuHeight - GAP - shownHeight))
  const menuX = align === 'right' ? Math.min(rect.x + rect.width, window.width - EDGE) - MENU_WIDTH : Math.max(EDGE, Math.min(rect.x + (rect.width >= window.width - 40 ? 18 : 0), window.width - EDGE - MENU_WIDTH))
  const menuY = y + shownHeight + GAP

  useEffect(() => {
    open.set(reduced ? withTiming(1, { duration: 160 }) : move(1, 'grow'))
  }, [open, reduced])
  const leave = (run?: () => void) => {
    if (closing) return
    setClosing(true)
    open.set(move(0, 'shrink', 0, () => {
      'worklet'
      scheduleOnRN(done)
    }))
    run?.()
  }
  const done = () => { if (held.get()?.id === id) held.set(null) }
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      leave()
      return true
    })
    return () => back.remove()
  })
  const choose = (index: number) => {
    const action = actions[index]
    if (!action) return
    hapticSelect()
    leave(action.onPress)
  }

  /** Which action is under a point, or -1. */
  const starts: number[] = []
  let offset = 0
  for (const group of groups) {
    for (const _ of group) {
      starts.push(offset)
      offset += ROW
    }
    offset += 8
  }
  useAnimatedReaction(
    () => {
      const px = finger.x.get()
      const py = finger.y.get()
      if (px < menuX - 20 || px > menuX + MENU_WIDTH + 20) return -1
      return starts.findIndex((start) => py >= menuY + start && py < menuY + start + ROW)
    },
    (index, before) => {
      if (index === before) return
      over.set(index)
      if (index >= 0) scheduleOnRN(hapticSelect)
    },
  )
  useAnimatedReaction(
    () => finger.up.get(),
    (count, before) => {
      if (before === null || count === before) return
      if (over.get() >= 0) scheduleOnRN(choose, over.get())
      over.set(-1)
      finger.x.set(NOWHERE)
    },
  )

  const shade = useAnimatedStyle(() => ({ opacity: open.get() }))
  const grown = useAnimatedStyle(() => ({
    opacity: Math.min(1, open.get() * 3),
    left: rect.x + (EDGE + 4 - rect.x) * open.get(),
    top: rect.y + (y - rect.y) * open.get(),
    width: rect.width + (window.width - 2 * (EDGE + 4) - rect.width) * open.get(),
    height: rect.height + (shownHeight - rect.height) * open.get(),
    borderRadius: 30 * open.get(),
  }))
  const lift = useAnimatedStyle(() => ({
    transform: [
      { translateY: (y - rect.y) * open.get() },
      { scale: 1 + (rect.width > window.width - 40 ? -0.03 : 0.03) * open.get() },
    ],
  }))
  const menu = useAnimatedStyle(() => ({
    opacity: Math.min(1, open.get() * 1.6),
    transform: [{ translateY: (1 - open.get()) * -14 }, { scale: 0.35 + 0.65 * open.get() }],
  }))
  const bar = useAnimatedStyle(() => ({
    opacity: Math.min(1, open.get() * 1.6),
    transform: [{ translateY: (1 - open.get()) * 18 }, { scale: 0.4 + 0.6 * open.get() }],
  }))
  const surface = isDark ? '#2a2a2f' : '#ffffff'
  const shadow = isDark ? '0 10px 34px rgba(0,0,0,0.5)' : '0 10px 34px rgba(0,0,0,0.16)'
  const barWidth = REACTIONS.length * 46 + 46 + 12
  const barX = align === 'right' ? Math.max(EDGE, Math.min(rect.x + rect.width, window.width - EDGE) - barWidth) : Math.max(EDGE, Math.min(rect.x, window.width - EDGE - barWidth))
  return (
    // While it goes back, the page is already usable again.
    <View style={StyleSheet.absoluteFill} pointerEvents={closing ? 'none' : 'auto'} accessibilityViewIsModal>
      <Animated.View style={[StyleSheet.absoluteFill, shade]}>
        <BlurView intensity={isDark ? 24 : 18} tint={isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.12)' }]} />
        <Pressable accessibilityRole="button" accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={() => leave()} />
      </Animated.View>
      {peek ? (
        <Animated.View style={[{ position: 'absolute', overflow: 'hidden', borderCurve: 'continuous', boxShadow: shadow, backgroundColor: theme.background }, grown]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Open" onPress={() => leave(peek.onPress)} style={{ flex: 1 }}>
            <View pointerEvents="none">{content}</View>
          </Pressable>
        </Animated.View>
      ) : <Animated.View
        pointerEvents="none"
        style={[{
          position: 'absolute', left: rect.x, top: rect.y, width: rect.width, height: shownHeight, overflow: 'hidden',
          borderRadius: radius || (rect.width > window.width - 40 ? 20 : 0), borderCurve: 'continuous', backgroundColor: background,
        }, lift]}
      >
        {content}
      </Animated.View>}
      {onReact ? (
        <Animated.View
          style={[{
            position: 'absolute', top: y - REACTION_BAR - GAP, left: barX, width: barWidth, borderRadius: 26, borderCurve: 'continuous',
            backgroundColor: surface, boxShadow: shadow, transformOrigin: align === 'right' ? 'bottom right' : 'bottom left', zIndex: 2,
          }, bar]}
        >
          <ScrollView scrollEnabled={more} style={{ maxHeight: 220 }} contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', padding: 6 }}>
            {(more ? [...REACTIONS, ...MORE_REACTIONS] : REACTIONS).map((emoji, index) => (
              <Reaction key={emoji} emoji={emoji} index={index} open={open} onPress={() => { hapticImpact(); leave(() => onReact(emoji)) }} />
            ))}
            <Pressable
              accessibilityRole="button" accessibilityLabel={more ? 'Fewer reactions' : 'More reactions'} onPress={() => { hapticSelect(); setMore(!more) }}
              style={{ width: 46, height: 40, alignItems: 'center', justifyContent: 'center' }}
            >
              <Image alt="" source={`sf:${more ? 'chevron.up' : 'plus'}`} style={{ width: 17, height: 17 }} contentFit="contain" tintColor={theme.muted as string} />
            </Pressable>
          </ScrollView>
        </Animated.View>
      ) : null}
      {actions.length ? (
        <Animated.View
          style={[{
            position: 'absolute', top: menuY, left: menuX, width: MENU_WIDTH, borderRadius: 24, borderCurve: 'continuous', overflow: 'hidden',
            backgroundColor: surface, transformOrigin: align === 'right' ? 'top right' : 'top left',
          }, menu]}
        >
          {groups.map((group, position) => (
            <React.Fragment key={position}>
              {position ? <View style={{ height: 8, backgroundColor: isDark ? '#1c1c20' : '#f0f0f2' }} /> : null}
              {group.map((action) => (
                <MenuRow key={action.label} action={action} index={actions.indexOf(action)} over={over} onPress={() => choose(actions.indexOf(action))} />
              ))}
            </React.Fragment>
          ))}
        </Animated.View>
      ) : null}
    </View>
  )
}

function Reaction({ emoji, index, open, onPress }: { emoji: string; index: number; open: SharedValue<number>; onPress: () => void }) {
  const pop = useSharedValue(0)
  useEffect(() => { pop.set(withDelay(Math.min(index, 6) * 22, move(1, 'grow'))) }, [index, pop])
  const style = useAnimatedStyle(() => ({ transform: [{ scale: Math.max(0.3, pop.get()) }], opacity: Math.min(1, open.get() * 1.4) }))
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`React with ${emoji}`} onPress={onPress}
      style={({ pressed }) => ({ width: 46, height: 40, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 1.25 : 1 }] })}>
      <Animated.View style={style}><T style={{ fontSize: 26, lineHeight: 33 }}>{emoji}</T></Animated.View>
    </Pressable>
  )
}

function MenuRow({ action, index, over, onPress }: { action: MenuAction; index: number; over: SharedValue<number>; onPress: () => void }) {
  const { theme, isDark } = useTheme()
  const color = action.destructive ? (isDark ? '#f87171' : '#dc2626') : (theme.foreground as string)
  const lit = useSharedValue(0)
  useAnimatedReaction(() => over.get() === index, (on, before) => { if (on !== before) lit.set(on ? 1 : 0) })
  const highlight = isDark ? '#3b3b42' : '#ececef'
  const style = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(lit.get(), [0, 1], ['rgba(127,127,127,0)', highlight]) }))
  return (
    <Animated.View style={style}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.label}
        onPress={onPress}
        onPressIn={() => lit.set(1)}
        onPressOut={() => lit.set(0)}
        style={{ height: ROW, flexDirection: 'row', alignItems: 'center', gap: 13, paddingHorizontal: 17 }}
      >
        <Image alt="" source={`sf:${action.icon}`} style={{ width: 19, height: 19 }} contentFit="contain" tintColor={color} />
        <T numberOfLines={1} style={{ flex: 1, color, fontSize: 16 }}>{action.label}</T>
      </Pressable>
    </Animated.View>
  )
}
