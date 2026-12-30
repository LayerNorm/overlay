import React from 'react'
import { Keyboard, Pressable, ScrollView, View } from 'react-native'
import { useAgentEyes } from '../../hooks/useAgentEyes'
import { Stack } from 'expo-router'
import { X } from 'lucide-react-native'
import { ConversationHeader } from '../navigation/nativeHeader'
import type { Theme } from '../../constants/theme'
import { OverlayMark } from '../shell/Brand'
import { useChatStarters } from '../../hooks/useChatStarters'
import { Starters } from './Starters'
import { T, IconButton } from '../shell/primitives'
import { BottomSheet } from '../ui/AppChrome'

export function ChatSheet({ modelPicker = false, ...props }: Omit<React.ComponentProps<typeof BottomSheet>, 'solid' | 'tall'> & { modelPicker?: boolean }) {
  return <BottomSheet {...props} solid tall={modelPicker} headerAction={<IconButton icon={X} label="Close" theme={props.theme} onPress={props.onClose} />} />
}

/** Native navigation bar for a conversation; actions sit in the trailing toolbar. */
export function ChatHeader({ title, subtitle, onPressTitle, onNew, onOptions, menu }: { theme: Theme; title: string; subtitle?: string; onPressTitle?: () => void; busy?: boolean; topInset?: number; onDrawer?: () => void; onNew?: () => void; onOptions?: () => void; onBack?: () => void; /** Native toolbar menu items shown under the "…" button (replaces `onOptions`). */ menu?: React.ReactNode }) {
  return (
    <ConversationHeader title={title} subtitle={subtitle} onPressTitle={onPressTitle}>
      {onNew && !menu ? <Stack.Toolbar.Button icon="square.and.pencil" accessibilityLabel="New chat" onPress={onNew} /> : null}
      {menu ? (
        <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="More options">
          {onNew ? <Stack.Toolbar.MenuAction icon="square.and.pencil" onPress={onNew}>New chat</Stack.Toolbar.MenuAction> : null}
          {menu}
        </Stack.Toolbar.Menu>
      ) : onOptions ? <Stack.Toolbar.Button icon="ellipsis" accessibilityLabel="More options" onPress={onOptions} /> : null}
    </ConversationHeader>
  )
}

const STARTERS = ['Plan my week', 'Write an email for me', 'Find something out'] as const

/** New personal chat: the Overlay mark glancing around, a prompt, and first messages above the composer. */
export function EmptyPersonalChat({ theme, onSuggest }: { theme: Theme; onSuggest: (text: string) => void }) {
  const eyes = useAgentEyes(true)
  const starters = useChatStarters()
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 14, paddingTop: 30, paddingBottom: 6 }}
      // Dragging down, or tapping, the empty space closes the keyboard, as in Messages.
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      alwaysBounceVertical
      showsVerticalScrollIndicator={false}
    >
      <Pressable accessible={false} onPress={Keyboard.dismiss} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingBottom: 30 }}>
        <OverlayMark size={88} color={theme.foreground} eyeX={eyes.x} eyeY={eyes.y} />
        <T style={{ marginTop: 10, fontSize: 24, lineHeight: 30, letterSpacing: -0.5, color: theme.foreground, fontFamily: 'GeistSemibold' }}>What’s on your mind?</T>
        <T style={{ color: theme.muted, fontSize: 16, lineHeight: 23, textAlign: 'center' }}>Ask anything, or pick one of these.</T>
      </Pressable>
      <Starters texts={starters ?? STARTERS} theme={theme} onPick={onSuggest} />
    </ScrollView>
  )
}
