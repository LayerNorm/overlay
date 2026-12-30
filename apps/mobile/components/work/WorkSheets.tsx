import React, { useEffect, useRef, useState } from 'react'
import { FlatList, KeyboardAvoidingView, Pressable, TextInput, View, useWindowDimensions } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { DatePicker, Host } from '@expo/ui/swift-ui'
import { datePickerStyle, tint } from '@expo/ui/swift-ui/modifiers'
import type { WorkContextRef, WorkItem, WorkPerson } from '@overlay/app-core'
import { contextHits, labelForLink, safeLinkUrl } from '../../../../src/shared/work/context-links'
import { formatWorkStartAt } from '../../../../src/shared/work/dates'
import { useTheme } from '../../hooks/useTheme'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { useLiveResource } from '../../hooks/useLiveResource'
import { dueLabel, fromWorkDate, quickDates, quickStarts, toggleDependency, toWorkDate } from '../../lib/work'
import { api } from '../../services/convexClient'
import { CardButton } from '../chat/cards'
import { Fold } from '../motion/Fold'
import { T } from '../shell/primitives'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Field } from '../ui/Field'
import { Group, GroupRow } from '../ui/Grouped'
import { SheetGrip, SheetModal } from '../ui/SheetModal'
import { useWorkClock, WorkAvatar, WorkStatusIcon } from './WorkParts'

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

/** Who checks the work. Only people do; with nobody named, whoever made the task does. */
export function ReviewerSheet({ visible, people, value, onChoose, onClose }: {
  visible: boolean
  people: readonly WorkPerson[]
  value: string | null
  onChoose: (userId: string | null) => void
  onClose: () => void
}) {
  const choose = (id: string | null) => {
    onClose()
    if (id !== value) onChoose(id)
  }
  return (
    <ChoiceSheet visible={visible} title="Reviewer" hint="They check the work before it’s done." onClose={onClose}>
      <Group inset={60} hint="With no reviewer, whoever made the task checks it.">
        {people.filter((person) => person.type === 'human' && person.userId).map((person) => (
          <GroupRow key={person.principalId} picture={<WorkAvatar person={person} size={30} />} title={person.displayName} chosen={person.userId === value} chevron={false} onPress={() => choose(person.userId)} />
        ))}
        <GroupRow picture={<WorkAvatar size={30} />} title="No one" chosen={!value} chevron={false} onPress={() => choose(null)} />
      </Group>
    </ChoiceSheet>
  )
}

/** When an agent starts on its own: a time in one tap, or any day and hour. */
export function StartSheet({ visible, value, onChoose, onClose }: {
  visible: boolean
  value: number | null
  onChoose: (at: number | null) => void
  onClose: () => void
}) {
  const { theme, isDark } = useTheme()
  const [other, setOther] = useState<Date | null>(null)
  const now = useWorkClock()
  // Read when it opens, so the times stay put while you look at them.
  const [times, setTimes] = useState(() => quickStarts(new Date()))
  const [shown, setShown] = useState(visible)
  if (visible !== shown) {
    setShown(visible)
    if (visible) setTimes(quickStarts(new Date()))
  }
  const close = () => {
    setOther(null)
    onClose()
  }
  const choose = (at: number | null) => {
    close()
    if (at !== value) onChoose(at)
  }
  const past = Boolean(other && other.getTime() < now)
  return (
    <ChoiceSheet visible={visible} title="When the agent starts" onClose={close}>
      {/* The calendar takes the place of the times, so its button is never below the screen. */}
      <Fold open={!other}>
        <Group inset={16}>
          <GroupRow title="Right away" chosen={value === null} chevron={false} onPress={() => choose(null)} />
          {times.map((time) => <GroupRow key={time.label} title={time.label} value={formatWorkStartAt(time.at)} chosen={value === time.at} chevron={false} onPress={() => choose(time.at)} />)}
          <GroupRow title="Another time" value={value !== null && !times.some((time) => time.at === value) ? formatWorkStartAt(value) : undefined} chevron={false} onPress={() => setOther(new Date(value ?? times.at(-1)?.at ?? Date.now()))} />
        </Group>
      </Fold>
      <Fold open={Boolean(other)}>
        <Host matchContents={{ vertical: true }} colorScheme={isDark ? 'dark' : 'light'} style={{ minHeight: 390 }}>
          <DatePicker
            title="Starts"
            selection={other ?? new Date()}
            displayedComponents={['date', 'hourAndMinute']}
            onDateChange={setOther}
            modifiers={[datePickerStyle('graphical'), tint(isDark ? '#8E8E93' : (theme.foreground as string))]}
          />
        </Host>
        <CardButton primary label={past ? 'Pick a time still to come' : 'Set time'} disabled={past} onPress={() => { if (other) choose(other.getTime()) }} dark={isDark} theme={theme} />
      </Fold>
    </ChoiceSheet>
  )
}

/** A few words to go with an answer, such as why not. `choices` are ready ones, sent with one tap. */
export function WordsSheet({ visible, title, hint, placeholder, action, choices, optional = false, maxLength = 500, value = '', onSend, onClose }: {
  visible: boolean
  title: string
  hint?: string
  placeholder: string
  action: string
  choices?: readonly string[]
  /** Can be sent with nothing written. */
  optional?: boolean
  maxLength?: number
  value?: string
  onSend: (text: string) => void
  onClose: () => void
}) {
  const { theme, isDark } = useTheme()
  const [text, setText] = useState(value)
  const [shown, setShown] = useState(visible)
  if (visible !== shown) {
    setShown(visible)
    if (visible) setText(value)
  }
  const field = useRef<TextInput>(null)
  const opens = visible && !choices
  useEffect(() => {
    if (!opens) return
    // Once the sheet is up, so the two don't move against each other.
    const timer = setTimeout(() => field.current?.focus(), 320)
    return () => clearTimeout(timer)
  }, [opens])
  const send = (words: string) => {
    onClose()
    onSend(words)
  }
  return (
    <ChoiceSheet visible={visible} title={title} hint={hint} onClose={onClose}>
      {choices ? (
        <Group inset={16}>
          {choices.map((choice) => <GroupRow key={choice} title={choice} chevron={false} onPress={() => send(choice)} />)}
        </Group>
      ) : null}
      <TextInput
        ref={field}
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
        selectionColor={theme.foreground as string}
        multiline
        maxLength={maxLength}
        value={text}
        onChangeText={setText}
        style={{ minHeight: choices ? 52 : 120, maxHeight: 220, borderRadius: 24, borderCurve: 'continuous', paddingHorizontal: 18, paddingTop: 15, paddingBottom: 15, textAlignVertical: 'top', backgroundColor: theme.surfaceSubtle, color: theme.foreground, fontFamily: 'Geist', fontSize: 16.5 }}
      />
      <CardButton primary label={action} disabled={!optional && !text.trim()} onPress={() => send(text.trim())} dark={isDark} theme={theme} />
    </ChoiceSheet>
  )
}

/** Ready answers for an idea you don't want. The agent reads them before it suggests more. */
const DISMISS_REASONS = ['Not now', 'Already done', 'Not useful', 'Too much work'] as const

/** Why an agent's idea is turned down. */
export function DismissSheet({ visible, onDismiss, onClose }: { visible: boolean; onDismiss: (reason: string) => void; onClose: () => void }) {
  return <WordsSheet visible={visible} title="Why not?" hint="The agent uses this to suggest better things." choices={DISMISS_REASONS} placeholder="Or say why" action="Dismiss" optional onSend={onDismiss} onClose={onClose} />
}

/** A tall sheet with a search field over a list. */
function SearchSheet<Row>({ visible, title, placeholder, query, onQuery, notice, rows, rowKey, renderRow, empty, onClose }: {
  visible: boolean
  title: string
  placeholder: string
  query: string
  onQuery: (query: string) => void
  notice?: string
  rows: readonly Row[]
  rowKey: (row: Row) => string
  renderRow: (row: Row) => React.ReactElement
  empty: string
  onClose: () => void
}) {
  const { theme, isDark } = useTheme()
  const { bottom } = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  return (
    <SheetModal visible={visible} onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" style={{ flex: 1, minHeight: 60 }} onPress={onClose} />
        <View style={{ height: height * 0.62, flexShrink: 1, marginHorizontal: 6, marginBottom: 6, borderRadius: 40, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: isDark ? '#141417' : theme.background }}>
          <SheetGrip>
            <T accessibilityRole="header" style={{ color: theme.foreground, fontSize: 19, lineHeight: 25, fontFamily: 'GeistSemibold', paddingHorizontal: 28, paddingTop: 14, paddingBottom: 12 }}>{title}</T>
          </SheetGrip>
          <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
            <Field symbol="magnifyingglass" placeholder={placeholder} accessibilityLabel={placeholder} autoCapitalize="none" autoCorrect={false} value={query} onChangeText={onQuery} />
          </View>
          {notice ? <T accessibilityRole="alert" style={{ color: theme.foreground, fontSize: 14, paddingHorizontal: 28, paddingBottom: 8 }}>{notice}</T> : null}
          <FlatList
            data={rows}
            keyExtractor={rowKey}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: Math.max(20, bottom) }}
            renderItem={({ item }) => renderRow(item)}
            ListEmptyComponent={<T style={{ color: theme.muted, fontSize: 15, textAlign: 'center', paddingTop: 30 }}>{empty}</T>}
          />
        </View>
      </KeyboardAvoidingView>
    </SheetModal>
  )
}

/** The tasks that have to finish first. What you tick is kept when you close it. */
export function DependsSheet({ visible, choices, value, onDone }: {
  visible: boolean
  choices: readonly WorkItem[]
  value: readonly string[]
  onDone: (ids: string[]) => void
}) {
  const { theme } = useTheme()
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
    <SearchSheet
      visible={visible} title="What has to finish first" placeholder="Search tasks" query={query} onQuery={setQuery} onClose={close}
      notice={full ? 'A task can depend on up to 50 others.' : undefined}
      rows={rows} rowKey={(task) => task.id}
      renderRow={(task) => <GroupRow picture={<WorkStatusIcon status={task.status} theme={theme} />} title={task.title} chosen={picked.includes(task.id)} chevron={false} onPress={() => toggle(task.id)} />}
      empty={needle ? 'Nothing found' : 'No other tasks yet'}
    />
  )
}

/** The larger task this one is a piece of. */
export function ParentSheet({ visible, choices, value, onChoose, onClose }: {
  visible: boolean
  choices: readonly WorkItem[]
  value: string | null
  onChoose: (id: string | null) => void
  onClose: () => void
}) {
  const { theme } = useTheme()
  const [query, setQuery] = useState('')
  const close = () => {
    setQuery('')
    onClose()
  }
  const choose = (id: string | null) => {
    close()
    if (id !== value) onChoose(id)
  }
  const needle = query.trim().toLowerCase()
  const rows = choices.filter((task) => task.id === value || (needle ? task.title.toLowerCase().includes(needle) : task.status !== 'done'))
  return (
    <SearchSheet<WorkItem | null>
      visible={visible} title="Part of" placeholder="Search tasks" query={query} onQuery={setQuery} onClose={close}
      rows={needle ? rows : [null, ...rows]} rowKey={(task) => task?.id ?? 'none'}
      renderRow={(task) => task
        ? <GroupRow picture={<WorkStatusIcon status={task.status} theme={theme} />} title={task.title} chosen={task.id === value} chevron={false} onPress={() => choose(task.id)} />
        : <GroupRow title="Nothing" chosen={!value} chevron={false} onPress={() => choose(null)} />}
      empty="Nothing found"
    />
  )
}

export const CONTEXT_SYMBOLS: Record<WorkContextRef['type'], string> = { file: 'doc', note: 'note.text', chat: 'bubble.left', link: 'link' }
export const CONTEXT_LABELS: Record<WorkContextRef['type'], string> = { file: 'File', note: 'Note', chat: 'Chat', link: 'Link' }

/** Something the task needs: found by name, or a pasted link. */
export function ContextSheet({ visible, workspaceId, taken, onAdd, onClose }: {
  visible: boolean
  workspaceId: string | null
  taken: readonly WorkContextRef[]
  onAdd: (ref: WorkContextRef) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const text = query.trim()
  const asked = useDebouncedValue(text, 200)
  const link = safeLinkUrl(text)
  const found = useLiveResource(api.search.browse.mentions, visible && workspaceId && !link ? { workspaceId, query: asked.length >= 2 ? asked : '' } : null)
  const close = () => {
    setQuery('')
    onClose()
  }
  const has = (ref: WorkContextRef) => taken.some((item) => item.type === ref.type && item.id === ref.id)
  const rows: WorkContextRef[] = link ? [{ type: 'link', id: link, label: labelForLink(link) }] : contextHits(found.data)
  const settled = asked === text && !found.loading
  return (
    <SearchSheet
      visible={visible} title="Add to this task" placeholder="Search, or paste a link" query={query} onQuery={setQuery} onClose={close}
      rows={rows.filter((ref) => !has(ref))} rowKey={(ref) => `${ref.type}:${ref.id}`}
      renderRow={(ref) => <GroupRow symbol={CONTEXT_SYMBOLS[ref.type]} title={ref.label} value={CONTEXT_LABELS[ref.type]} chevron={false} onPress={() => { close(); onAdd(ref) }} />}
      empty={found.error ? 'Search could not load. Check your connection.' : !settled ? 'Searching…' : text.length < 2 ? 'Search your files, notes and chats.' : 'Nothing found'}
    />
  )
}
