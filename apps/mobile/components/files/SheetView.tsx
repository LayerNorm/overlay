import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, KeyboardAvoidingView, Pressable, TextInput, View, type FlatList } from 'react-native'
import { Stack } from 'expo-router'
import { useHeaderHeight } from '@react-navigation/elements'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Image } from 'expo-image'
import Animated, { useAnimatedReaction, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import type { Theme } from '../../constants/theme'
import { useContentWidth } from '../../hooks/useContentWidth'
import { useTheme } from '../../hooks/useTheme'
import { isAmount, parseSheet, setCell, sheetText, type Sheet, type SheetRow } from '../../lib/csv'
import { hapticSelect } from '../../lib/haptics'
import { spring } from '../../lib/motion'
import { T } from '../shell/primitives'
import { GlassSurface } from '../ui/GlassSurface'
import { FilePageError } from './FilePageError'
import { SaveProblem, SaveState } from './SaveStatus'
import { useTextDraft, type SaveText } from './useTextDraft'
import { ZoomDismissal } from './ZoomDismissal'

const LINE = 46
const BAR = 50
const MOST_ROWS = 5_000
/** How far past each side of the screen columns are drawn, and how often that is worked out again. */
const ASIDE = 400
const STEP = 200

/** A comma or tab separated file as a sheet. With `edit`, a cell can be changed and the file saves itself. */
export function SheetView({ name, text, load, theme, edit }: {
  name: string
  text?: string
  load: () => Promise<string>
  theme: Theme
  edit?: { updatedAt: number; onSave: SaveText }
}) {
  const [loaded, setLoaded] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(load)
  useEffect(() => { latest.current = load }, [load])
  const source = text || (edit ? text : loaded)
  const waiting = source === undefined
  useEffect(() => {
    if (!waiting) return
    let active = true
    void latest.current()
      .then(async (uri) => (await fetch(uri)).text())
      .then((value) => { if (active) setLoaded(value) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [waiting, attempt])
  const header = useHeaderHeight()
  const options = (
    <>
      <Stack.Screen options={{ title: name, fullScreenGestureEnabled: false }} />
      {/* A sheet moves in every direction, so only its header closes the page. */}
      <ZoomDismissal below={header} />
    </>
  )
  if (failed)
    return <>{options}<FilePageError theme={theme} text="Could not open this file. Check your connection and try again." onRetry={() => { setFailed(false); setAttempt((value) => value + 1) }} /></>
  if (waiting)
    return <>{options}<View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.background }}><ActivityIndicator color={theme.muted} /></View></>
  if (!source.trim())
    return <>{options}<FilePageError theme={theme} text="This file is empty." /></>
  return <>{options}{edit ? <EditableSheet name={name} text={source} edit={edit} /> : <ReadOnlySheet text={source} />}</>
}

function ReadOnlySheet({ text }: { text: string }) {
  const sheet = useMemo(() => parseSheet(text), [text])
  return <Grid sheet={sheet} opened={text} />
}

function EditableSheet({ name, text, edit }: { name: string; text: string; edit: { updatedAt: number; onSave: SaveText } }) {
  const { theme } = useTheme()
  const draft = useTextDraft({ title: name, saved: text, updatedAt: edit.updatedAt }, edit.onSave)
  const [{ opened, sheet, edits }, setState] = useState(() => ({ opened: text as string | null, sheet: parseSheet(text), edits: 0 }))
  // The file as someone else left it, after a change here was given up or there was none.
  const given = draft.body.toText ? null : draft.body.text
  if (given !== null && given !== opened) setState({ opened: given, sheet: parseSheet(given), edits })
  const [generation, setGeneration] = useState({ of: given, key: text })
  if (given !== null && given !== generation.of) setGeneration({ of: given, key: given })
  return (
    <>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <View style={{ alignItems: 'center', maxWidth: 220 }}>
              <T accessibilityRole="header" numberOfLines={1} style={{ color: theme.foreground, fontFamily: 'GeistSemibold', fontSize: 17 }}>{name}</T>
              <SaveState draft={draft} />
            </View>
          ),
        }}
      />
      <Grid
        sheet={sheet} opened={generation.key} notice={<SaveProblem draft={draft} thing="sheet" />}
        onCell={(row, column, value) => {
          const next = setCell(sheet, row, column, value)
          if (next === sheet) return
          setState({ opened: null, sheet: next, edits: edits + 1 })
          draft.setBody({ text: `edit ${edits + 1}`, toText: () => sheetText(next) })
        }}
      />
    </>
  )
}

type Column = { width: number; left: number; right: boolean }

/**
 * The cells. The first row and the first column stay in view, and the bar at the bottom shows the chosen cell in full.
 * `opened` is the text the sheet was read from: which lines and widths are shown only changes when that does.
 */
function Grid({ sheet, opened, notice, onCell }: { sheet: Sheet; opened: string; notice?: React.ReactNode; onCell?: (row: number, column: number, value: string) => void }) {
  const { theme } = useTheme()
  const top = useHeaderHeight()
  const viewport = useContentWidth()
  const list = useRef<FlatList<number>>(null)
  const input = useRef<TextInput>(null)
  const x = useSharedValue(0)
  const y = useSharedValue(0)
  const onX = useAnimatedScrollHandler((event) => { x.set(Math.max(0, event.contentOffset.x)) })
  const onY = useAnimatedScrollHandler((event) => { y.set(event.contentOffset.y) })
  const { lines, more, columns } = useMemo(() => {
    const filled = sheet.rows.flatMap((row, index) => (row.raw.trim() ? [index] : []))
    const lines = filled.slice(0, MOST_ROWS + 1)
    const sample = lines.slice(0, 200).map((index) => sheet.rows[index]!.cells)
    let left = 0
    const columns: Column[] = Array.from({ length: Math.max(1, ...sample.map((cells) => cells.length)) }, (_, index) => {
      const longest = Math.max(...sample.map((cells) => (cells[index] ?? '').length))
      const width = Math.round(Math.min(index ? 260 : 180, Math.max(index ? 112 : 142, longest * 8.4 + 30)))
      const values = sample.slice(1).map((cells) => cells[index] ?? '').filter((value) => value.trim())
      left += width
      return { width, left: left - width, right: index > 0 && values.length > 0 && values.every(isAmount) }
    })
    return { lines, more: filled.length > lines.length, columns }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened])
  const [chosen, setChosen] = useState({ line: Math.min(1, lines.length - 1), column: Math.min(1, columns.length - 1) })
  const line = Math.min(chosen.line, lines.length - 1)
  const column = Math.min(chosen.column, columns.length - 1)
  const row = sheet.rows[lines[line]!]!
  const headings = sheet.rows[lines[0]!]!
  const value = row.cells[column] ?? ''
  const first = columns[0]!.width
  const total = columns.at(-1)!.left + columns.at(-1)!.width

  // A wide sheet draws only the columns near the screen, or every row would hold all of them.
  const [step, setStep] = useState(0)
  useAnimatedReaction(() => Math.floor(x.get() / STEP), (now, before) => { if (now !== before && before !== null) scheduleOnRN(setStep, now) })
  const from = columns.findIndex((item) => item.left + item.width > step * STEP - ASIDE)
  const past = columns.findIndex((item) => item.left > (step + 1) * STEP + viewport + ASIDE)
  const to = past < 0 ? columns.length : past

  const choose = (nextLine: number, nextColumn: number) => {
    hapticSelect()
    if (nextLine === line && nextColumn === column) input.current?.focus()
    else setChosen({ line: nextLine, column: nextColumn })
  }
  const down = () => {
    if (lines.length < 2) return
    const next = line >= lines.length - 1 ? 1 : line + 1
    setChosen({ line: next, column })
    list.current?.scrollToOffset({ offset: Math.max(0, (next - 1) * LINE - 120), animated: true })
  }
  const press = useRef(choose)
  useEffect(() => { press.current = choose })
  const [onPress] = useState(() => (at: number, cell: number) => press.current(at, cell))
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, paddingTop: top, backgroundColor: theme.background }}>
      <View style={{ flex: 1 }}>
      {notice}
      <View style={{ flex: 1, overflow: 'hidden' }}>
        <Animated.ScrollView horizontal bounces={false} contentInsetAdjustmentBehavior="never" keyboardShouldPersistTaps="handled" scrollEventThrottle={16} onScroll={onX} contentContainerStyle={{ minWidth: '100%' }}>
          <View style={{ width: total }}>
            <Line cells={headings.cells} columns={columns} from={from} to={to} x={x} line={0} heading chosen={line === 0 ? column : -1} onPress={onPress} />
            <Animated.FlatList
              ref={list as never}
              data={lines.slice(1)}
              keyExtractor={(index) => String(index)}
              getItemLayout={(_, index) => ({ length: LINE, offset: LINE * index, index })}
              contentInsetAdjustmentBehavior="never" keyboardShouldPersistTaps="handled" scrollEventThrottle={16} onScroll={onY}
              initialNumToRender={20} windowSize={5}
              contentContainerStyle={{ paddingBottom: BAR + 60 }}
              ListFooterComponent={more ? <T style={{ color: theme.muted, fontSize: 14, padding: 16, maxWidth: viewport }}>Only the first 5,000 rows are shown. Save a copy to see them all.</T> : null}
              renderItem={({ item, index }) => <Line cells={sheet.rows[item]!.cells} columns={columns} from={from} to={to} x={x} line={index + 1} chosen={-1} onPress={onPress} />}
              extraData={[sheet, from, to]}
            />
          </View>
        </Animated.ScrollView>
        {line > 0 ? <Outline key={column ? 'cell' : 'name'} column={columns[column]!} pinned={!column} edge={column ? first : 0} top={(line - 1) * LINE} x={x} y={y} color={theme.foreground as string} /> : null}
      </View>
      <CellBar
        input={input} label={line ? [row.cells[0], headings.cells[column]].filter((part, at) => part && (at || column)).join(', ') : 'Heading'} value={value} number={columns[column]!.right && line > 0}
        onChange={onCell ? (text) => onCell(lines[line]!, column, text) : undefined} onNext={down}
      />
      </View>
    </KeyboardAvoidingView>
  )
}

const Line = memo(function Line({ cells, columns, from, to, x, line, heading = false, chosen, onPress }: {
  cells: SheetRow['cells']; columns: Column[]; from: number; to: number; x: SharedValue<number>; line: number; heading?: boolean; chosen: number; onPress: (line: number, column: number) => void
}) {
  const { theme } = useTheme()
  const pinned = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }))
  return (
    <View style={{ height: LINE }}>
      {columns.map((column, index) => (index && (index < from || index >= to) ? null : (
        <Animated.View key={index} style={[{ position: 'absolute', left: column.left, width: column.width, height: LINE, zIndex: index ? 0 : 1 }, index ? null : pinned]}>
          <Pressable
            accessibilityRole="button" accessibilityLabel={`${cells[index]?.trim() || 'Empty'}${heading ? ', heading' : ''}`} onPress={() => onPress(line, index)}
            style={{
              flex: 1, justifyContent: 'center', paddingHorizontal: 14, borderBottomWidth: 1, borderRightWidth: 1, borderColor: theme.border,
              backgroundColor: heading ? (chosen === index ? theme.border : theme.surfaceSubtle) : theme.background,
            }}
          >
            <T
              numberOfLines={1} maxFontSizeMultiplier={1.4}
              style={{
                fontSize: 15, color: heading ? theme.muted : theme.foreground, textAlign: column.right ? 'right' : 'left', fontVariant: ['tabular-nums'],
                fontFamily: heading || !index ? 'GeistMedium' : 'Geist',
              }}
            >
              {cells[index] ?? ''}
            </T>
          </Pressable>
        </Animated.View>
      )))}
    </View>
  )
})

/** Glides from cell to cell, and stays behind the headings and the first column. */
function Outline({ column, pinned, edge, top, x, y, color }: { column: Column; pinned: boolean; edge: number; top: number; x: SharedValue<number>; y: SharedValue<number>; color: string }) {
  const left = useSharedValue(column.left)
  const width = useSharedValue(column.width)
  const down = useSharedValue(top)
  useEffect(() => {
    left.set(withSpring(column.left, spring(0.26, 0.86)))
    width.set(withSpring(column.width, spring(0.26, 0.86)))
    down.set(withSpring(top, spring(0.26, 0.86)))
  }, [column, top, left, width, down])
  const style = useAnimatedStyle(() => ({
    width: width.get(),
    transform: [{ translateX: pinned ? 0 : left.get() - edge - x.get() }, { translateY: down.get() - y.get() }],
  }))
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: LINE, left: edge, right: 0, bottom: 0, overflow: 'hidden' }}>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, height: LINE, borderWidth: 2, borderColor: color, borderRadius: 7, borderCurve: 'continuous' }, style]} />
    </View>
  )
}

function CellBar({ input, label, value, number, onChange, onNext }: { input: React.RefObject<TextInput | null>; label: string; value: string; number: boolean; onChange?: (value: string) => void; onNext: () => void }) {
  const { theme, isDark } = useTheme()
  const { bottom } = useSafeAreaInsets()
  const [writing, setWriting] = useState(false)
  // A cell that holds several lines keeps them.
  const long = /[\r\n]/.test(value)
  return (
    <GlassSurface
      style={{
        position: 'absolute', left: 14, right: 14, bottom: writing ? 8 : Math.max(bottom, 12), minHeight: BAR, borderRadius: BAR / 2, borderCurve: 'continuous', overflow: 'hidden',
        flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 18, paddingRight: 6, backgroundColor: isDark ? 'rgba(44,44,50,0.72)' : 'rgba(255,255,255,0.72)',
      }}
    >
      <T numberOfLines={1} maxFontSizeMultiplier={1.4} style={{ color: theme.muted, fontSize: 16, maxWidth: '45%', flexShrink: 1 }}>{label}</T>
      <TextInput
        ref={input} accessibilityLabel={label ? `Value of ${label}` : 'Value'} value={value} onChangeText={onChange} editable={Boolean(onChange)}
        multiline={long || !onChange} submitBehavior="submit" onSubmitEditing={onNext} returnKeyType="next" selectTextOnFocus autoCorrect={false} autoCapitalize="none"
        keyboardType={number ? 'numbers-and-punctuation' : 'default'} keyboardAppearance={isDark ? 'dark' : 'light'} selectionColor={theme.foreground as string}
        placeholder={onChange ? 'Empty' : ''} placeholderTextColor={theme.mutedLight as string} onFocus={() => setWriting(true)} onBlur={() => setWriting(false)}
        style={{ flex: 1, minHeight: long || !onChange ? 0 : BAR, maxHeight: 120, paddingTop: 0, paddingBottom: 0, textAlign: 'right', fontFamily: 'Geist', fontSize: 16, fontVariant: ['tabular-nums'], color: theme.foreground }}
      />
      <Pressable
        accessibilityRole="button" accessibilityLabel="Next cell down" hitSlop={6} onPress={() => { hapticSelect(); onNext() }}
        style={({ pressed }) => ({ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1, backgroundColor: isDark ? '#45454d' : '#0a0a0a' })}
      >
        <Image alt="" source="sf:arrow.down" contentFit="contain" tintColor="#ffffff" style={{ width: 17, height: 17 }} />
      </Pressable>
    </GlassSurface>
  )
}
