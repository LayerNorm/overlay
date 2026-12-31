import React, { useState } from 'react'
import { Pressable, View } from 'react-native'
import { Button, Host, Image as Symbol, Menu } from '@expo/ui/swift-ui'
import { frame } from '@expo/ui/swift-ui/modifiers'
import { Image } from 'expo-image'
import type { MessageQueue } from '../../hooks/useMessageQueue'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { T } from '../shell/primitives'
import { GlassSurface } from '../ui/GlassSurface'

const BUTTON = 38
/** A longer list shows two and says how many more there are. */
const MOST = 3

/** Messages that go after the running reply, above the message bar. */
export function WaitingMessages<Message>({ queue, onEdit }: {
  queue: MessageQueue<Message>
  /** Puts a message back in the box. */
  onEdit: (id: string) => void
}) {
  const { theme, isDark } = useTheme()
  const [open, setOpen] = useState(false)
  const { items, paused } = queue
  if (!items.length) return null
  const folded = items.length > MOST && !open
  const shown = folded ? items.slice(0, MOST - 1) : items
  return (
    <GlassSurface style={{ marginHorizontal: 14, marginBottom: 6, borderRadius: 23, borderCurve: 'continuous', overflow: 'hidden', paddingTop: 11, paddingBottom: 5 }}>
      <T style={{ color: theme.muted, fontSize: 13, lineHeight: 18, paddingHorizontal: 17 }}>
        {paused ? 'Paused until you send something' : items.length === 1 ? 'Sends when this reply ends' : 'Send one after another when this reply ends'}
      </T>
      {shown.map((item, index) => (
        <View key={item.id} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingLeft: 17, paddingRight: 6 }}>
          <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 16, lineHeight: 21 }}>{item.text}</T>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Send now: ${item.text}`}
            onPress={() => { hapticSelect(); queue.sendNow(item.id) }}
            style={({ pressed }) => ({ width: BUTTON, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}
          >
            <Image alt="" source="sf:arrow.up" style={{ width: 16, height: 16 }} contentFit="contain" tintColor={theme.foreground as string} />
          </Pressable>
          <View accessibilityLabel={`More for: ${item.text}`} style={{ width: BUTTON, height: 44 }}>
            <Host style={{ width: BUTTON, height: 44 }} colorScheme={isDark ? 'dark' : 'light'} ignoreSafeArea="keyboard">
              <Menu label={<Symbol systemName="ellipsis" size={16} color={theme.muted as string} modifiers={[frame({ width: BUTTON, height: 44 })]} />}>
                <Button label="Edit" systemImage="pencil" onPress={() => onEdit(item.id)} />
                {index > 0 ? <Button label="Move up" systemImage="arrow.up" onPress={() => queue.move(item.id, -1)} /> : null}
                {index < items.length - 1 ? <Button label="Move down" systemImage="arrow.down" onPress={() => queue.move(item.id, 1)} /> : null}
                <Button label="Remove" systemImage="trash" role="destructive" onPress={() => queue.remove(item.id)} />
              </Menu>
            </Host>
          </View>
        </View>
      ))}
      {items.length > MOST ? (
        <Pressable accessibilityRole="button" onPress={() => { hapticSelect(); setOpen(!open) }} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 17 }}>
          <T style={{ color: theme.muted, fontSize: 15 }}>{folded ? `${items.length - shown.length} more` : 'Show less'}</T>
        </Pressable>
      ) : null}
    </GlassSurface>
  )
}
