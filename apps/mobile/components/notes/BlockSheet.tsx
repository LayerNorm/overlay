import React, { useEffect, useRef, useState } from 'react'
import { Keyboard, ScrollView, TextInput, View } from 'react-native'
import { useTheme } from '../../hooks/useTheme'
import { CardButton } from '../chat/cards'
import { DocumentMarkdown } from '../knowledge/DocumentMarkdown'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow } from '../ui/Grouped'
import { writeBlock, type NoteBlock } from './noteText'

/** A block being added, or one in the note that was tapped. `block` is null for one that can only be taken out. */
export type OpenBlock = { alt?: string; markdown?: string; block: NoteBlock | null }

const NAMES = { table: 'Table', math: 'Equation', code: 'Code' }

const CELL = 132

/** Writes a table, an equation or code, which the page itself only shows. */
export function BlockSheet({ open, onSave, onRemove, onClose }: {
  open: OpenBlock | null
  onSave: (block: NoteBlock) => void
  onRemove: () => void
  onClose: () => void
}) {
  // The sheet keeps what it held while it slides away.
  const [shown, setShown] = useState(open)
  const [block, setBlock] = useState(open?.block ?? null)
  const [cell, setCell] = useState<[row: number, column: number] | null>(null)
  if (open && open !== shown) {
    setShown(open)
    setBlock(open.block)
    setCell(null)
  }
  const cells = useRef<Record<string, TextInput | null>>({})
  const words = useRef<TextInput>(null)
  const fresh = Boolean(open && !open.alt)
  useEffect(() => {
    if (!fresh) return
    // Once the sheet is up, so the two don't move against each other.
    const timer = setTimeout(() => (words.current ?? cells.current['0:0'])?.focus(), 320)
    return () => clearTimeout(timer)
  }, [fresh])
  const { theme, isDark } = useTheme()
  const field = { borderRadius: 20, borderCurve: 'continuous' as const, paddingHorizontal: 16, paddingTop: 13, paddingBottom: 13, backgroundColor: theme.surfaceSubtle, color: theme.foreground, fontSize: 15 }
  const plain = { autoCapitalize: 'none' as const, autoCorrect: false, spellCheck: false, smartInsertDelete: false, selectionColor: theme.foreground as string, placeholderTextColor: theme.muted }
  const empty = !block || (block.kind === 'table' ? !block.rows.some((row) => row.some((value) => value.trim())) : !block.text.trim())

  function table(rows: string[][]) {
    const columns = Math.max(...rows.map((row) => row.length))
    const change = (next: string[][]) => setBlock({ kind: 'table', rows: next })
    const [row, column] = cell ?? [rows.length - 1, columns - 1]
    const alone = cell !== null
    return (
      <>
        <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
          style={{ borderRadius: 20, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }} contentContainerStyle={{ minWidth: '100%' }}>
          <View style={{ flex: 1 }}>
            {rows.map((line, at) => (
              <View key={at} style={{ flexDirection: 'row', borderTopWidth: at ? 1 : 0, borderColor: theme.border }}>
                {Array.from({ length: columns }, (_, index) => (
                  <TextInput
                    key={index} accessibilityLabel={at ? `Row ${at}, column ${index + 1}` : `Heading of column ${index + 1}`}
                    value={line[index] ?? ''} placeholder={at ? '' : 'Heading'} placeholderTextColor={theme.muted} selectionColor={theme.foreground as string}
                    ref={(input) => { cells.current[`${at}:${index}`] = input }}
                    // Return goes on to the next cell, as Tab does in a spreadsheet.
                    returnKeyType={at === rows.length - 1 && index === columns - 1 ? 'done' : 'next'} submitBehavior="submit"
                    onSubmitEditing={() => (cells.current[index + 1 < columns ? `${at}:${index + 1}` : `${at + 1}:0`] ?? { focus: Keyboard.dismiss }).focus()}
                    onFocus={() => setCell([at, index])}
                    onChangeText={(value) => change(rows.map((other, r) => r === at ? Array.from({ length: columns }, (_, c) => (c === index ? value : line[c] ?? '')) : other))}
                    style={{ flexGrow: 1, width: CELL, minHeight: 46, paddingHorizontal: 14, paddingVertical: 12, borderLeftWidth: index ? 1 : 0, borderColor: theme.border, color: theme.foreground, fontSize: 15, fontFamily: at ? 'Geist' : 'GeistSemibold' }}
                  />
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
        <Group inset={16}>
          <GroupRow symbol="plus" title="Add a row" chevron={false} onPress={() => change([...rows.slice(0, row + 1), Array.from({ length: columns }, () => ''), ...rows.slice(row + 1)])} />
          <GroupRow symbol="plus" title="Add a column" chevron={false} onPress={() => change(rows.map((line) => Array.from({ length: columns + 1 }, (_, c) => (c <= column ? line[c] : c === column + 1 ? '' : line[c - 1]) ?? '')))} />
          {alone && row > 0 && row < rows.length && rows.length > 2 ? <GroupRow symbol="minus" title={`Remove row ${row}`} chevron={false} onPress={() => { change(rows.filter((_, r) => r !== row)); setCell(null) }} /> : null}
          {alone && column < columns && columns > 1 ? <GroupRow symbol="minus" title={`Remove column ${column + 1}`} chevron={false} onPress={() => { change(rows.map((line) => line.filter((_, c) => c !== column))); setCell(null) }} /> : null}
        </Group>
      </>
    )
  }

  return (
    <ChoiceSheet visible={Boolean(open)} title={block ? NAMES[block.kind] : shown?.markdown?.includes('<iframe') ? 'Video' : 'Divider'} onClose={onClose}>
      {block?.kind === 'table' ? table(block.rows) : null}
      {block?.kind === 'math' ? (
        <>
          <TextInput {...plain} ref={words} accessibilityLabel="Equation" placeholder="E = mc^2" multiline value={block.text} onChangeText={(text) => setBlock({ ...block, text })} style={[field, { minHeight: 90, maxHeight: 200, fontFamily: 'Menlo' }]} />
          {block.text.trim() ? <DocumentMarkdown theme={theme} text={writeBlock(block)} /> : null}
        </>
      ) : null}
      {block?.kind === 'code' ? (
        <>
          <TextInput {...plain} ref={words} accessibilityLabel="Code" placeholder="Code" multiline value={block.text} onChangeText={(text) => setBlock({ ...block, text })} style={[field, { minHeight: 150, maxHeight: 280, fontFamily: 'Menlo', fontSize: 14 }]} />
          <TextInput {...plain} accessibilityLabel="Language" placeholder="Language, if you like" value={block.language} onChangeText={(language) => setBlock({ ...block, language })} style={field} />
        </>
      ) : null}
      {block ? <CardButton primary label={shown?.alt ? 'Done' : 'Add'} disabled={empty} onPress={() => onSave(block)} dark={isDark} theme={theme} /> : null}
      {shown?.alt ? <Group inset={16}><GroupRow symbol="trash" title="Remove from the note" destructive chevron={false} onPress={onRemove} /></Group> : null}
    </ChoiceSheet>
  )
}
