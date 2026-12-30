import React, { createContext, useContext, useState } from 'react'
import { View } from 'react-native'
import { Image } from 'expo-image'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  interpolate, useAnimatedReaction, useAnimatedStyle, useSharedValue, type EntryAnimationsValues, type SharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact } from '../../lib/haptics'
import { move, rubberBand } from '../../lib/motion'
import { RISE } from '../motion/transitions'
import { T } from '../shell/primitives'

/** How far a message is pulled before letting go replies to it, and how much room its time needs. */
const REPLY_AT = 54
const TIME_WIDTH = 62
/** Where typed words sit in the message bar, from the left of the page. */
const FIELD_TEXT_X = 85
const BUBBLE_PADDING = 15

type Conversation = {
  /** All rows move together when one is pulled left to show the times. */
  pull: SharedValue<number>
  /** Whether any row has been pulled yet. */
  moved: SharedValue<boolean>
  opened: number
  /** Messages that have already moved in, so scrolling back to one doesn't play it again. */
  arrived: Set<number>
}
const ConversationContext = createContext<Conversation | null>(null)
export function ConversationGestures({ children }: { children: React.ReactNode }) {
  const pull = useSharedValue(0)
  const moved = useSharedValue(false)
  const [value] = useState<Conversation>(() => ({ pull, moved, opened: Date.now(), arrived: new Set() }))
  return <ConversationContext.Provider value={value}>{children}</ConversationContext.Provider>
}

/** What you send lifts out of the message bar, where you typed it, into its bubble. */
export const LIFT_OUT = (values: EntryAnimationsValues) => {
  'worklet'
  const from = FIELD_TEXT_X - (values.targetGlobalOriginX + BUBBLE_PADDING)
  return {
    initialValues: { transform: [{ translateX: from }, { translateY: 8 }] },
    animations: { transform: [{ translateX: move(0, 'arrive') }, { translateY: move(0, 'arrive') }] },
  }
}

/**
 * One message with its gestures: pull it right to reply, or left to see when each message was sent. The rest of the
 * conversation scrolls as usual.
 */
export function MessageRow({ at, sent = false, onReply, children }: {
  at: number
  sent?: boolean
  onReply?: () => void
  children: React.ReactNode
}) {
  const { theme } = useTheme()
  const own = useSharedValue(0)
  const alone = useSharedValue(0)
  const still = useSharedValue(false)
  const conversation = useContext(ConversationContext)
  const pull = conversation?.pull ?? alone
  const moved = conversation?.moved ?? still
  // Only what is said while the conversation is open moves in. What you send yourself comes out of the message bar.
  const [arriving] = useState(() => {
    if (!conversation || sent || at <= conversation.opened || conversation.arrived.has(at)) return false
    conversation.arrived.add(at)
    return true
  })
  const canReply = Boolean(onReply)
  const reply = () => onReply?.()
  const pan = Gesture.Pan()
    .activeOffsetX([-14, canReply ? 14 : 9999])
    .failOffsetY([-10, 10])
    .onStart(() => moved.set(true))
    .onUpdate((event) => {
      const x = event.translationX
      if (x > 0 && canReply) own.set(x < REPLY_AT ? x : REPLY_AT + rubberBand(x - REPLY_AT, 90))
      else pull.set(x > -TIME_WIDTH ? Math.min(0, x) : -TIME_WIDTH + rubberBand(x + TIME_WIDTH, 60))
    })
    .onEnd(() => { if (own.get() >= REPLY_AT) scheduleOnRN(reply) })
    .onFinalize((event) => {
      own.set(move(0, 'settle', event.velocityX))
      pull.set(move(0, 'settle', event.velocityX))
    })
  useAnimatedReaction(() => own.get() >= REPLY_AT, (past, before) => { if (past && before === false) scheduleOnRN(hapticImpact) })
  // Empty until something is pulled. See `lib/motion.ts`.
  const row = useAnimatedStyle(() => (moved.get() ? { transform: [{ translateX: own.get() + pull.get() }] } : {}))
  const arrow = useAnimatedStyle(() => (!moved.get() ? { opacity: 0 } : {
    opacity: interpolate(own.get(), [14, REPLY_AT], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(own.get(), [14, REPLY_AT], [0.5, 1], 'clamp') }],
  }))
  const time = useAnimatedStyle(() => ({ opacity: interpolate(-pull.get(), [8, TIME_WIDTH], [0, 1], 'clamp') }))
  return (
    <GestureDetector gesture={pan}>
      <Animated.View entering={arriving ? RISE : undefined} accessibilityActions={canReply ? [{ name: 'reply', label: 'Reply' }] : undefined} onAccessibilityAction={reply}>
        {canReply ? (
          <Animated.View style={[{ position: 'absolute', left: 6, top: 0, bottom: 0, justifyContent: 'center' }, arrow]}>
            <View style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}>
              <Image alt="" source="sf:arrowshape.turn.up.left.fill" style={{ width: 15, height: 15 }} contentFit="contain" tintColor={theme.muted as string} />
            </View>
          </Animated.View>
        ) : null}
        <Animated.View style={row}>
          {children}
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', right: -TIME_WIDTH - 6, width: TIME_WIDTH, top: 0, bottom: 0, justifyContent: 'center' }, time]}>
            <T style={{ color: theme.muted, fontSize: 12.5, fontVariant: ['tabular-nums'] }}>{clock(at)}</T>
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  )
}

const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
