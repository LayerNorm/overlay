import React, { useRef, useState } from 'react'
import { Alert, Linking, Pressable, TextInput, View } from 'react-native'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import type { WorkContextRef, WorkDoneWhen, WorkItem, WorkPerson } from '@overlay/app-core'
import { safeLinkUrl } from '../../../../src/shared/work/context-links'
import { WORK_LIMITS } from '../../../../src/shared/work/status'
import { useTheme } from '../../hooks/useTheme'
import { hapticImpact, hapticSelect } from '../../lib/haptics'
import { openConversationDestination } from '../../lib/notificationRouting'
import { dependencyChoices, WORK_STATUS_LABELS } from '../../lib/work'
import { T } from '../shell/primitives'
import { Group, GroupRow } from '../ui/Grouped'
import { TaskCheck } from './TaskRow'
import { WorkAvatar, WorkStatusIcon } from './WorkParts'
import { CONTEXT_LABELS, CONTEXT_SYMBOLS, ContextSheet, DependsSheet } from './WorkSheets'

/** The last row of a list you can add to: type, and Return adds it. */
export function AddField({ label, maxLength, multiline = false, busy = false, onAdd }: {
  label: string
  maxLength: number
  multiline?: boolean
  busy?: boolean
  /** False keeps the words, because they were not saved. */
  onAdd: (text: string) => Promise<boolean>
}) {
  const { theme, isDark } = useTheme()
  const [text, setText] = useState('')
  const lock = useRef(false)
  const ready = Boolean(text.trim()) && !busy
  const add = (typed: string) => {
    const words = typed.trim()
    if (!words || busy || lock.current) return
    lock.current = true
    hapticImpact()
    // Empty at once, for the next one. What was not saved comes back, unless something new is there.
    setText('')
    void onAdd(words).then((ok) => { if (!ok) setText((now) => now || typed) }).finally(() => { lock.current = false })
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingLeft: 16, paddingRight: 8 }}>
      <TextInput
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={theme.muted}
        multiline={multiline}
        maxLength={maxLength}
        value={text}
        onChangeText={setText}
        returnKeyType={multiline ? 'default' : 'done'}
        submitBehavior={multiline ? 'newline' : 'submit'}
        onSubmitEditing={multiline ? undefined : (event) => add(event.nativeEvent.text)}
        style={{ flex: 1, minHeight: 52, maxHeight: 160, paddingTop: 15, paddingBottom: 15, fontFamily: 'Geist', fontSize: 16.5, color: theme.foreground }}
      />
      {text.trim() ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: send`}
          accessibilityState={{ disabled: !ready }}
          disabled={!ready}
          hitSlop={6}
          onPress={() => add(text)}
          style={{ width: 36, height: 52, alignItems: 'center', justifyContent: 'center', opacity: ready ? 1 : 0.3 }}
        >
          <Image alt="" source="sf:arrow.up.circle.fill" style={{ width: 28, height: 28 }} contentFit="contain" tintColor={isDark ? '#a1a1aa' : (theme.foreground as string)} />
        </Pressable>
      ) : null}
    </View>
  )
}

/** Takes one thing off a list. */
function RemoveButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6} onPress={() => { hapticSelect(); onPress() }} style={({ pressed }) => ({ width: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}>
      <Image alt="" source="sf:xmark" style={{ width: 12, height: 12 }} contentFit="contain" tintColor={theme.mutedLight as string} />
    </Pressable>
  )
}

function Removable({ label, onRemove, children }: { label: string; onRemove?: () => void; children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row' }}>
      <View style={{ flex: 1 }}>{children}</View>
      {onRemove ? <RemoveButton label={label} onPress={onRemove} /> : null}
    </View>
  )
}

/** What finished means, as a checklist. Words are changed where they stand; emptied, the line goes. */
export function DoneWhen({ items, editable, onChange }: { items: readonly WorkDoneWhen[]; editable: boolean; onChange: (items: WorkDoneWhen[]) => Promise<boolean> }) {
  const done = items.filter((item) => item.checked).length
  const set = (index: number, change: Partial<WorkDoneWhen>) => void onChange(items.map((item, at) => (at === index ? { ...item, ...change } : item)))
  const drop = (index: number) => void onChange(items.filter((_, at) => at !== index))
  if (!editable && !items.length) return null
  return (
    <Group label={items.length ? `Done when · ${done} of ${items.length}` : 'Done when'}>
      {items.map((item, index) => (
        <Removable key={`${index}:${item.text}`} label={`Remove ${item.text}`} onRemove={editable ? () => drop(index) : undefined}>
          <Condition item={item} editable={editable} onToggle={() => set(index, { checked: !item.checked })} onText={(text) => (text ? set(index, { text }) : drop(index))} />
        </Removable>
      ))}
      {editable && items.length < WORK_LIMITS.doneWhenItems ? (
        <AddField label={items.length ? 'Add another' : 'Say what finished means'} maxLength={WORK_LIMITS.doneWhenText} onAdd={(text) => onChange([...items, { text, checked: false }])} />
      ) : null}
    </Group>
  )
}

function Condition({ item, editable, onToggle, onText }: { item: WorkDoneWhen; editable: boolean; onToggle: () => void; onText: (text: string) => void }) {
  const { theme } = useTheme()
  const [draft, setDraft] = useState<string | null>(null)
  const words = { flex: 1, fontFamily: 'Geist', fontSize: 16.5, lineHeight: 22, color: item.checked ? theme.muted : theme.foreground }
  return (
    <View style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center' }}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={item.text}
        accessibilityState={{ checked: item.checked, disabled: !editable }}
        disabled={!editable}
        onPress={() => { hapticSelect(); onToggle() }}
        style={{ alignSelf: 'stretch', justifyContent: 'center', paddingLeft: 16, paddingRight: 12 }}
      >
        <TaskCheck status={item.checked ? 'done' : 'todo'} size={22} />
      </Pressable>
      {editable ? (
        <TextInput
          accessibilityLabel={`Change: ${item.text}`}
          multiline
          scrollEnabled={false}
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
          maxLength={WORK_LIMITS.doneWhenText}
          value={draft ?? item.text}
          onChangeText={setDraft}
          onBlur={() => {
            const text = draft?.replace(/\s+/g, ' ').trim()
            setDraft(null)
            if (text !== undefined && text !== item.text) onText(text)
          }}
          style={[words, { paddingTop: 14, paddingBottom: 14 }]}
        />
      ) : <T style={[words, { paddingVertical: 14, paddingRight: 16 }]}>{item.text}</T>}
    </View>
  )
}

/** Smaller pieces of a task, each with its own owner and status. */
export function Subtasks({ items, people, editable, onOpen, onAdd }: {
  items: readonly WorkItem[]
  people: readonly WorkPerson[]
  editable: boolean
  onOpen: (id: string) => void
  onAdd: (title: string) => Promise<boolean>
}) {
  if (!editable && !items.length) return null
  return (
    <Group label="Subtasks">
      {items.map((task) => (
        <GroupRow
          key={task.id}
          picture={<WorkAvatar person={people.find((person) => person.principalId === task.assigneePrincipalId)} size={26} working={task.status === 'progress'} />}
          title={task.title}
          value={WORK_STATUS_LABELS[task.status]}
          onPress={() => onOpen(task.id)}
        />
      ))}
      {editable ? <AddField label="Add a subtask" maxLength={WORK_LIMITS.title} onAdd={onAdd} /> : null}
    </Group>
  )
}

/** Files, notes, chats and links the task needs. */
export function Related({ items, workspaceId, editable, onChange }: { items: readonly WorkContextRef[]; workspaceId: string | null; editable: boolean; onChange: (items: WorkContextRef[]) => Promise<boolean> }) {
  const router = useRouter()
  const [adding, setAdding] = useState(false)
  const open = (ref: WorkContextRef) => {
    if (ref.type === 'chat') void openConversationDestination(router, ref.id)
    else if (ref.type === 'link') {
      // Anyone who can edit the task can put a link on it, so only web addresses open.
      const url = safeLinkUrl(ref.id)
      if (url) void Linking.openURL(url).catch(() => Alert.alert('Could not open the link', 'Try again in a moment.'))
    } else router.push({ pathname: ref.type === 'note' ? '/note/[id]' : '/file/[id]', params: { id: ref.id } })
  }
  if (!editable && !items.length) return null
  return (
    <>
      <Group label="Related">
        {items.map((ref, index) => (
          <Removable key={`${ref.type}:${ref.id}:${index}`} label={`Remove ${ref.label}`} onRemove={editable ? () => void onChange(items.filter((_, at) => at !== index)) : undefined}>
            <GroupRow symbol={CONTEXT_SYMBOLS[ref.type]} title={ref.label} value={CONTEXT_LABELS[ref.type]} chevron={!editable} onPress={() => open(ref)} />
          </Removable>
        ))}
        {editable && items.length < WORK_LIMITS.contextItems ? <GroupRow symbol="plus" title="Add a file, note, chat or link" chevron={false} onPress={() => setAdding(true)} /> : null}
      </Group>
      <ContextSheet visible={adding} workspaceId={workspaceId} taken={items} onClose={() => setAdding(false)} onAdd={(ref) => void onChange([...items, ref])} />
    </>
  )
}

/** What has to finish before this, and what can start after it. */
export function WaitsOn({ item, items, editable, onOpen, onChange }: {
  item: WorkItem
  items: readonly WorkItem[]
  editable: boolean
  onOpen: (id: string) => void
  onChange: (blockedBy: string[]) => Promise<boolean>
}) {
  const { theme } = useTheme()
  const [picking, setPicking] = useState(false)
  const before = item.blockedBy.map((id) => ({ id, task: items.find((other) => other.id === id) }))
  const after = items.filter((other) => other.blockedBy.includes(item.id))
  if (!editable && !before.length && !after.length) return null
  return (
    <>
      {before.length || editable ? (
        <Group label="Waits for">
          {before.map(({ id, task }) => (
            <Removable key={id} label={`Stop waiting for ${task?.title ?? 'this task'}`} onRemove={editable ? () => void onChange(item.blockedBy.filter((other) => other !== id)) : undefined}>
              {task
                ? <GroupRow picture={<WorkStatusIcon status={task.status} theme={theme} size={20} />} title={task.title} value={WORK_STATUS_LABELS[task.status]} chevron={!editable} onPress={() => onOpen(id)} />
                : <GroupRow symbol="lock" title="Another task" />}
            </Removable>
          ))}
          {editable ? <GroupRow symbol="plus" title="Add a task to wait for" chevron={false} onPress={() => setPicking(true)} /> : null}
        </Group>
      ) : null}
      {after.length ? (
        <Group label="Waiting for this">
          {after.map((task) => <GroupRow key={task.id} picture={<WorkStatusIcon status={task.status} theme={theme} size={20} />} title={task.title} value={WORK_STATUS_LABELS[task.status]} onPress={() => onOpen(task.id)} />)}
        </Group>
      ) : null}
      <DependsSheet
        visible={picking}
        choices={picking ? dependencyChoices(items, item.id) : []}
        value={item.blockedBy}
        onDone={(blockedBy) => {
          setPicking(false)
          if (blockedBy.length !== item.blockedBy.length || blockedBy.some((id) => !item.blockedBy.includes(id))) void onChange(blockedBy)
        }}
      />
    </>
  )
}
