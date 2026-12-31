import React, { useMemo, useState } from 'react'
import { FlatList, Pressable, View } from 'react-native'
import { Image } from 'expo-image'
import { IMPORTED_CHAT_SOURCE_NAMES } from '@overlay/desktop-bridge/imported-chats'
import { CHAT_RANGES, chatDay, chatsShown, pickerNote, plural } from '../../../../src/shared/chat-import/apps'
import type { ImportPicking } from '../../hooks/useChatImport'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { PillButton } from '../creatures/PillButton'
import { T } from '../shell/primitives'
import { Chips } from '../ui/Chips'
import { Field } from '../ui/Field'
import { Hint } from '../ui/Grouped'
import { NativePageSheet } from '../ui/NativePageSheet'
import { ProgressLine } from '../ui/ProgressLine'

type Saving = { done: number; total: number } | null

/** Choosing which chats of an export to add. Everything in it starts chosen. */
export function ChatPickerSheet({ picking, saving, onAdd, onClose }: { picking: ImportPicking | null; saving: Saving; onAdd: (ids: string[]) => void; onClose: () => void }) {
  return (
    <NativePageSheet visible={picking !== null} title={picking ? `${IMPORTED_CHAT_SOURCE_NAMES[picking.source]} chats` : ''} onClose={() => { if (!saving) onClose() }}>
      {picking ? <Picker picking={picking} saving={saving} onAdd={onAdd} /> : null}
    </NativePageSheet>
  )
}

function Picker({ picking, saving, onAdd }: { picking: ImportPicking; saving: Saving; onAdd: (ids: string[]) => void }) {
  const { theme } = useTheme()
  const { chats } = picking
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(chats.map(chat => chat.sourceId)))
  const [words, setWords] = useState('')
  const [range, setRange] = useState<string>(CHAT_RANGES[0].label)
  const [now] = useState(() => Date.now())
  const days = CHAT_RANGES.find(({ label }) => label === range)?.days ?? null
  const shown = useMemo(() => chatsShown(chats, { words, days, now }), [chats, days, now, words])
  const allOn = shown.length > 0 && shown.every(chat => picked.has(chat.sourceId))
  const set = (ids: string[], on: boolean) => {
    hapticSelect()
    setPicked(current => {
      const next = new Set(current)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }
  const filtered = Boolean(words.trim()) || days !== null

  return (
    <View style={{ flex: 1 }}>
      <View style={{ gap: 10, paddingBottom: 6 }}>
        <Field symbol="magnifyingglass" placeholder="Search" accessibilityLabel="Search these chats" value={words} onChangeText={setWords} clearButtonMode="while-editing" autoCorrect={false} returnKeyType="search" />
        <Chips options={CHAT_RANGES.map(({ label }) => ({ value: label as string, label }))} value={range} onChange={setRange} />
      </View>
      <FlatList
        data={shown}
        keyExtractor={chat => chat.sourceId}
        extraData={picked}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: 12 }}
        ListHeaderComponent={shown.length ? <Row title={filtered ? 'All shown' : 'All chats'} strong on={allOn} disabled={saving !== null} onPress={() => set(shown.map(chat => chat.sourceId), !allOn)} /> : null}
        ListEmptyComponent={<View style={{ paddingTop: 30 }}><Hint>No matches.</Hint></View>}
        renderItem={({ item }) => <Row title={item.title} day={chatDay(item.updatedAt)} on={picked.has(item.sourceId)} disabled={saving !== null} onPress={() => set([item.sourceId], !picked.has(item.sourceId))} />}
      />
      <View style={{ paddingTop: 10, paddingBottom: 12, gap: 10 }}>
        {saving ? (
          <View style={{ height: 54, justifyContent: 'center', gap: 10, paddingHorizontal: 16 }}>
            <T style={{ color: theme.foreground, fontSize: 15, textAlign: 'center' }}>{`Adding ${saving.done.toLocaleString('en-US')} of ${saving.total.toLocaleString('en-US')}`}</T>
            <ProgressLine label="Adding your chats" done={saving.done} total={saving.total} />
          </View>
        ) : <PillButton label={picked.size ? `Add ${plural(picked.size, 'chat')}` : 'Add chats'} disabled={!picked.size} onPress={() => onAdd([...picked])} />}
        <T style={{ color: theme.muted, fontSize: 13.5, lineHeight: 19, textAlign: 'center', paddingHorizontal: 12 }}>{saving ? 'Keep Overlay open until it’s done.' : pickerNote(picking.groupedByDay)}</T>
      </View>
    </View>
  )
}

function Row({ title, day, strong = false, on, disabled, onPress }: { title: string; day?: string; strong?: boolean; on: boolean; disabled: boolean; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable accessible accessibilityRole="checkbox" accessibilityLabel={day ? `${title}, ${day}` : title} accessibilityState={{ checked: on, disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => ({ minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 4, opacity: pressed ? 0.6 : 1 })}>
      <Image alt="" source={`sf:${on ? 'checkmark.circle.fill' : 'circle'}`} style={{ width: 23, height: 23 }} contentFit="contain" tintColor={(on ? theme.foreground : theme.muted) as string} />
      <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 16, lineHeight: 22, fontFamily: strong ? 'GeistMedium' : 'Geist' }}>{title}</T>
      {day ? <T style={{ color: theme.muted, fontSize: 14 }}>{day}</T> : null}
    </Pressable>
  )
}
