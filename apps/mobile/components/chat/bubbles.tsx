import React, { memo, useEffect, useMemo, useState } from 'react'
import { AccessibilityInfo, Pressable, View, type ViewStyle } from 'react-native'
import Animated from 'react-native-reanimated'
import { ChevronDown, ChevronRight } from 'lucide-react-native'
import type { Theme } from '../../constants/theme'
import { useChatTextSize } from '../../hooks/useChatTextSize'
import { hapticSelect } from '../../lib/haptics'
import { openLink } from '../../lib/openLink'
import { replyBubbles } from '../../lib/replyBubbles'
import { Fold } from '../motion/Fold'
import { HoldMenu, type MenuGroups } from '../motion/HoldMenu'
import { RollingLine } from '../motion/RollingLine'
import { APPEAR, RISE } from '../motion/transitions'
import { T } from '../shell/primitives'
import { WorkMarkdown } from '../work/WorkMarkdown'
import { LIFT_OUT } from './MessageRow'

/** The shared pieces of every conversation: agent threads, direct messages and channels all draw with these. */

const BUBBLE_MAX_WIDTH = 310
const RADIUS = 21

export type BubbleColors = { background: string; text: string }

/** What holding a message offers. The actions are read as it opens. */
export type Hold = { groups: () => MenuGroups; onReact?: (emoji: string) => void }

/** Anything in a message that can be held: it lifts off the page with reactions above it and actions below. */
export function Holdable({ hold, mine = false, radius = RADIUS, style, children }: {
  hold?: Hold
  mine?: boolean
  radius?: number
  style?: ViewStyle
  children: React.ReactNode
}) {
  return hold
    ? <HoldMenu groups={hold.groups} onReact={hold.onReact} align={mine ? 'right' : 'left'} radius={radius} style={style}>{children}</HoldMenu>
    : <View style={style}>{children}</View>
}

/** One bubble. Holding it lifts it; `wide` fills the row for long, structured replies. */
export function Bubble({
  children,
  background,
  mine = false,
  wide = false,
  flush = false,
  hold,
  sent = false,
}: {
  children: React.ReactNode
  background: string
  mine?: boolean
  wide?: boolean
  /** No inner padding, for a photo that fills its bubble. */
  flush?: boolean
  hold?: Hold
  /** Just sent from here, so it comes out of the message bar. */
  sent?: boolean
}) {
  return (
    <Animated.View entering={sent ? LIFT_OUT : undefined} style={{ alignSelf: wide ? 'stretch' : mine ? 'flex-end' : 'flex-start', maxWidth: wide ? undefined : BUBBLE_MAX_WIDTH }}>
      <Holdable hold={hold} mine={mine}>
        <View style={{ paddingHorizontal: flush ? 0 : 15, paddingVertical: flush ? 0 : 10, backgroundColor: background, borderRadius: RADIUS, borderCurve: 'continuous', overflow: flush ? 'hidden' : undefined }}>
          {children}
        </View>
      </Holdable>
    </Animated.View>
  )
}

const LINK = /(https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]}'"])/g

/** What a person typed, as they typed it, with its web links tappable. */
export function PlainText({ text, color }: { text: string; color: string }) {
  const size = useChatTextSize()
  const pieces = useMemo(() => text.split(LINK), [text])
  return (
    <T style={{ color, fontSize: size, lineHeight: Math.round(size * 1.38) }}>
      {pieces.map((piece, index) => index % 2 ? (
        <T key={index} accessibilityRole="link" style={{ color, textDecorationLine: 'underline' }}
          onPress={() => void openLink(piece).catch(() => undefined)}>
          {piece}
        </T>
      ) : piece)}
    </T>
  )
}

/** An agent's text: a bubble for each short paragraph, or one wide bubble for a long, structured reply. */
export const ReplyText = memo(function ReplyText({ text, theme, dark, hold }: {
  text: string
  theme: Theme
  dark: boolean
  hold?: Hold
}) {
  const size = useChatTextSize()
  const bubbles = useMemo(() => replyBubbles(text), [text])
  return (
    <View style={{ gap: 4 }}>
      {bubbles.map((bubble, index) => (
        // The first bubble keeps its place while a reply is written, so it grows instead of being replaced.
        <Bubble key={index} background={theme.surfaceSubtle as string} wide={bubble.wide} hold={hold}>
          <WorkMarkdown
            text={bubble.text}
            theme={theme}
            variant="chat"
            fontSize={size}
            codeBackground={dark ? '#2a2a2f' : '#e4e4e7'}
          />
        </Bubble>
      ))}
    </View>
  )
})

/** The quiet, centered line that says when this part of the conversation happened. */
export function TimeLine({ label, theme }: { label: string; theme: Theme }) {
  return (
    <T style={{ alignSelf: 'center', color: theme.muted, fontSize: 12.5, paddingTop: 18, paddingBottom: 10 }}>{label}</T>
  )
}

/** Something that happened rather than something said: "Maya joined", "Automation ran". */
export function SystemLine({ text, theme }: { text: string; theme: Theme }) {
  return (
    <T style={{ alignSelf: 'center', textAlign: 'center', color: theme.muted, fontSize: 13, paddingVertical: 8, paddingHorizontal: 24 }}>{text}</T>
  )
}

/** Someone else's name over their first bubble, in conversations with more than two. */
export function AuthorName({ name, theme }: { name: string; theme: Theme }) {
  return (
    <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13, fontFamily: 'GeistMedium', paddingLeft: 15, paddingBottom: 3 }}>{name}</T>
  )
}

/** A row that opens the work behind a reply. */
export function WorkRow({ label, expanded, onToggle, theme }: { label: string; expanded: boolean; onToggle: () => void; theme: Theme }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      accessibilityLabel={label}
      onPress={() => {
        hapticSelect()
        onToggle()
      }}
      hitSlop={6}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6, paddingLeft: 15, alignSelf: 'flex-start' }}
    >
      <T style={{ fontSize: 14, color: theme.muted }}>{label}</T>
      {expanded ? <ChevronDown size={14} color={theme.mutedLight} /> : <ChevronRight size={14} color={theme.mutedLight} />}
    </Pressable>
  )
}

/** The steps under an open {@link WorkRow}. */
export function WorkSteps({ open, children, theme }: { open: boolean; children: React.ReactNode; theme: Theme }) {
  return (
    <Fold open={open}>
      <View style={{ marginLeft: 17, paddingLeft: 12, paddingRight: 8, marginBottom: 6, borderLeftWidth: 1.5, borderLeftColor: theme.border, gap: 1 }}>
        {children}
      </View>
    </Fold>
  )
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    let active = true
    void AccessibilityInfo.isReduceMotionEnabled().then((on) => { if (active) setReduced(on) }).catch(() => undefined)
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced)
    return () => {
      active = false
      subscription.remove()
    }
  }, [])
  return reduced
}

/** What an agent is doing right now, beside its avatar. Each step rolls to the next; the avatar only moves its eyes. */
export function LiveStatus({ avatar, label, theme, expanded, onToggle }: {
  avatar: React.ReactNode
  label: string
  theme: Theme
  expanded?: boolean
  onToggle?: () => void
}) {
  return (
    <Animated.View entering={APPEAR}>
      <Pressable
        accessibilityRole={onToggle ? 'button' : 'text'}
        accessibilityState={onToggle ? { expanded } : undefined}
        accessibilityLabel={label}
        accessibilityLiveRegion="polite"
        disabled={!onToggle}
        onPress={onToggle}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 6, minHeight: 40 }}
      >
        {avatar}
        <RollingLine text={label} style={{ color: theme.muted, fontSize: 15 }} />
      </Pressable>
    </Animated.View>
  )
}

export type ReactionChip = { emoji: string; count: number; reactedByCurrentPrincipal: boolean }

/** Reactions sit on the bubble's lower edge, ringed in the page color. */
export function ReactionRow({ reactions, mine = false, theme, onToggle }: {
  reactions: readonly ReactionChip[]
  mine?: boolean
  theme: Theme
  onToggle?: (emoji: string) => void
}) {
  if (!reactions.length) return null
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2, marginTop: -7, paddingHorizontal: 10, alignSelf: mine ? 'flex-end' : 'flex-start' }}>
      {reactions.map((reaction) => (
        <Animated.View key={reaction.emoji} entering={RISE}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${reaction.emoji}, ${reaction.count}`}
          accessibilityState={{ selected: reaction.reactedByCurrentPrincipal }}
          hitSlop={6}
          onPress={() => {
            hapticSelect()
            onToggle?.(reaction.emoji)
          }}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            height: 28,
            paddingHorizontal: 8,
            borderRadius: 14,
            borderWidth: 2,
            borderColor: theme.background,
            backgroundColor: reaction.reactedByCurrentPrincipal ? theme.border : theme.surfaceSubtle,
          }}
        >
          <T style={{ fontSize: 13 }}>{reaction.emoji}</T>
          {reaction.count > 1 ? <T style={{ fontSize: 12, color: theme.muted }}>{reaction.count}</T> : null}
        </Pressable>
        </Animated.View>
      ))}
    </View>
  )
}

/** Opens the thread under a message. */
export function ReplyCount({ count, mine = false, dark, onPress }: { count: number; mine?: boolean; dark: boolean; onPress?: () => void }) {
  if (!count) return null
  return (
    <Pressable accessibilityRole="button" hitSlop={8} onPress={onPress}
      style={{ alignSelf: mine ? 'flex-end' : 'flex-start', paddingHorizontal: 15, paddingVertical: 6 }}>
      <T style={{ color: linkColor(dark), fontSize: 13.5, fontFamily: 'GeistMedium' }}>{count === 1 ? '1 reply' : `${count} replies`}</T>
    </Pressable>
  )
}

export function linkColor(dark: boolean): string {
  return dark ? '#7ab0ff' : '#2563eb'
}

/** The message this one answers, small and quiet above it. */
export function ReplyQuote({ text, mine = false, theme, onPress }: { text: string; mine?: boolean; theme: Theme; onPress?: () => void }) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={`Reply to: ${text}`}
      disabled={!onPress}
      onPress={onPress}
      style={{
        alignSelf: mine ? 'flex-end' : 'flex-start',
        maxWidth: 270,
        marginBottom: 3,
        paddingHorizontal: 10,
        borderLeftWidth: mine ? 0 : 2,
        borderRightWidth: mine ? 2 : 0,
        borderColor: theme.border,
      }}
    >
      <T numberOfLines={2} style={{ color: theme.muted, fontSize: 12.5, lineHeight: 17 }}>{text}</T>
    </Pressable>
  )
}

/** Under your message when it is slow to go, or could not. */
export function Delivery({ state, dark, theme, onRetry }: { state?: 'sending' | 'failed'; dark: boolean; theme: Theme; onRetry?: () => void }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (state !== 'sending') return
    const timer = setTimeout(() => setSlow(true), 1500)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [state])
  if (!state || (state === 'sending' && !slow)) return null
  if (state === 'sending') return <T style={{ alignSelf: 'flex-end', color: theme.muted, fontSize: 12.5, paddingTop: 3, paddingRight: 6 }}>Sending</T>
  return (
    <Pressable accessibilityRole="button" hitSlop={8} onPress={onRetry} style={{ alignSelf: 'flex-end', paddingTop: 4, paddingRight: 6 }}>
      <T style={{ color: dark ? '#f87171' : '#dc2626', fontSize: 13 }}>Not sent. Tap to try again.</T>
    </Pressable>
  )
}
