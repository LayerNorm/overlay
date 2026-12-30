import React, { useState } from 'react'
import { FlatList, KeyboardAvoidingView, Pressable, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { DatePicker, Host } from '@expo/ui/swift-ui'
import { datePickerStyle, tint } from '@expo/ui/swift-ui/modifiers'
import type { WorkItem, WorkPerson } from '@overlay/app-core'
import { useTheme } from '../../hooks/useTheme'
import { dueLabel, fromWorkDate, quickDates, toggleDependency, toWorkDate } from '../../lib/work'
import { Fold } from '../motion/Fold'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Field } from '../ui/Field'
import { Group, GroupRow } from '../ui/Grouped'
import { SheetModal } from '../ui/SheetModal'
import { WorkAvatar } from './WorkParts'

/** A day in one tap, or any day from the calendar. */
export function DateSheet({ visible, title, value, today, onChoose, onClose }: {
  visible: boolean
  title: string
  value: string | null
  today: string
  onChoose: (date: string | null) => void
  onClose: () => void
}) {
  const { theme, isDark } = useTheme()
  const [calendar, setCalendar] = useState(false)
  const close = () => {
    setCalendar(false)
    onClose()
  }
  const choose = (date: string | null) => {
    close()
    if (date !== value) onChoose(date)
  }
  const days = quickDates(today)
  const other = Boolean(value && !days.some((day) => day.date === value))
  return (
    <ChoiceSheet visible={visible} title={title} onClose={close}>
      <Group inset={16}>
        {days.map((day) => <GroupRow key={day.date} title={day.label} chosen={value === day.date} chevron={false} onPress={() => choose(day.date)} />)}
        <GroupRow title="Another day" value={other ? dueLabel(value!, today) : undefined} chosen={other} chevron={false} onPress={() => setCalendar(!calendar)} />
        <GroupRow title="No date" chosen={!value} chevron={false} onPress={() => choose(null)} />
      </Group>
      <Fold open={calendar}>
        <Host matchContents={{ vertical: true }} colorScheme={isDark ? 'dark' : 'light'} style={{ minHeight: 330 }}>
          <DatePicker
            title={title}
            selection={fromWorkDate(value ?? today)}
            displayedComponents={['date']}
            onDateChange={(date) => { if (toWorkDate(date) !== (value ?? today)) choose(toWorkDate(date)) }}
            modifiers={[datePickerStyle('graphical'), tint(isDark ? '#8E8E93' : (theme.foreground as string))]}
          />
        </Host>
      </Fold>
    </ChoiceSheet>
  )
}

export function PersonSheet({ visible, people, value, onChoose, onClose }: {
  visible: boolean
  people: readonly WorkPerson[]
  value: string | null
  onChoose: (principalId: string | null) => void
  onClose: () => void
}) {
  const choose = (id: string | null) => {
    onClose()
    if (id !== value) onChoose(id)
  }
  return (
    <ChoiceSheet visible={visible} title="Who does it" hint="Giving it to an agent starts the work." onClose={onClose}>
      <Group inset={60}>
        {people.map((person) => (
          <GroupRow key={person.principalId} picture={<WorkAvatar person={person} size={30} />} title={person.displayName} chosen={person.principalId === value} chevron={false} onPress={() => choose(person.principalId)} />
        ))}
        <GroupRow picture={<WorkAvatar size={30} />} title="Nobody yet" chosen={!value} chevron={false} onPress={() => choose(null)} />
      </Group>
    </ChoiceSheet>
  )
}

/** The tasks that have to finish first. What you tick is kept when you close it. */
export function DependsSheet({ visible, choices, value, onDone }: {
  visible: boolean
  choices: readonly WorkItem[]
  value: readonly string[]
  onDone: (ids: string[]) => void
}) {
  const { theme, isDark } = useTheme()
  const { bottom } = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const [draft, setDraft] = useState<string[] | null>(null)
  const [query, setQuery] = useState('')
  const [full, setFull] = useState(false)
  const picked = draft ?? [...value]
  const close = () => {
    onDone(picked)
    setDraft(null)
    setQuery('')
    setFull(false)
  }
  const toggle = (id: string) => {
    const next = toggleDependency(picked, id)
    setFull(!next)
    if (next) setDraft(next)
  }
  const needle = query.trim().toLowerCase()
  const rows = choices
    .filter((task) => value.includes(task.id) || task.status !== 'done' || needle)
    .filter((task) => !needle || task.title.toLowerCase().includes(needle))
    .sort((a, b) => Number(value.includes(b.id)) - Number(value.includes(a.id)))
  return (
    <SheetModal visible={visible} onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" style={{ flex: 1, minHeight: 60 }} onPress={close} />
        <View style={{ height: height * 0.62, flexShrink: 1, marginHorizontal: 6, marginBottom: 6, borderRadius: 40, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: isDark ? '#141417' : theme.background }}>
          <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 19, lineHeight: 25, fontFamily: 'GeistSemibold', paddingHorizontal: 28, paddingTop: 22, paddingBottom: 12 }}>What has to finish first</T>
          <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
            <Field symbol="magnifyingglass" placeholder="Search tasks" accessibilityLabel="Search tasks" value={query} onChangeText={setQuery} />
          </View>
          {full ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 14, paddingHorizontal: 28, paddingBottom: 8 }}>A task can depend on up to 50 others.</T> : null}
          <FlatList
            data={rows}
            keyExtractor={(task) => task.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: Math.max(20, bottom) }}
            renderItem={({ item }) => <GroupRow title={item.title} chosen={picked.includes(item.id)} chevron={false} onPress={() => toggle(item.id)} />}
            ListEmptyComponent={<T style={{ color: theme.muted, fontSize: 15, textAlign: 'center', paddingTop: 30 }}>{needle ? 'Nothing found' : 'No other tasks yet'}</T>}
          />
        </View>
      </KeyboardAvoidingView>
    </SheetModal>
  )
}
