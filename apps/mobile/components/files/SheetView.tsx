import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, ScrollView, View } from 'react-native'
import { useHeaderHeight } from '@react-navigation/elements'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Theme } from '../../constants/theme'
import { isAmount, parseCsv } from '../../lib/csv'
import { T } from '../shell/primitives'
import { FilePageError } from './FilePageError'

/** A comma-separated file as a sheet at reading size: its first row stays in view, and wide sheets scroll sideways. */
export function SheetView({ text, load, theme }: { text?: string; load: () => Promise<string>; theme: Theme }) {
  const top = useHeaderHeight()
  const { bottom } = useSafeAreaInsets()
  const [loaded, setLoaded] = useState<string>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const latest = useRef(load)
  useEffect(() => { latest.current = load }, [load])
  const source = text || loaded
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

  const { rows, more } = useMemo(() => parseCsv(source ?? ''), [source])
  const columns = useMemo(() => {
    const sample = rows.slice(0, 200)
    return Array.from({ length: Math.max(0, ...sample.map((row) => row.length)) }, (_, index) => {
      const longest = Math.max(...sample.map((row) => (row[index] ?? '').length))
      const values = sample.slice(1).map((row) => row[index] ?? '').filter((value) => value.trim())
      return { width: Math.min(260, Math.max(84, longest * 8.8 + 32)), right: values.length > 0 && values.every(isAmount) }
    })
  }, [rows])

  if (failed)
    return <FilePageError theme={theme} text="Could not open this file. Check your connection and try again." onRetry={() => { setFailed(false); setAttempt((value) => value + 1) }} />
  if (waiting)
    return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={theme.muted} /></View>
  if (!rows.length)
    return <FilePageError theme={theme} text="This file is empty." />

  const line = (row: string[], header = false) => (
    <View style={{ flexDirection: 'row', backgroundColor: header ? theme.surfaceSubtle : theme.background, borderBottomWidth: 1, borderBottomColor: theme.border }}>
      {columns.map((column, index) => (
        <T key={index} selectable numberOfLines={header ? 2 : 4}
          style={{
            width: column.width, paddingHorizontal: 16, paddingVertical: 13, fontSize: 16, lineHeight: 21, color: theme.foreground,
            textAlign: column.right ? 'right' : 'left', fontVariant: ['tabular-nums'], ...(header ? { fontFamily: 'GeistMedium' } : {}),
          }}>
          {row[index] ?? ''}
        </T>
      ))}
    </View>
  )
  return (
    <View style={{ flex: 1, paddingTop: top, backgroundColor: theme.background }}>
      <ScrollView horizontal contentInsetAdjustmentBehavior="never" contentContainerStyle={{ minWidth: '100%' }}>
        <FlatList
          data={rows.slice(1)}
          keyExtractor={(_, index) => String(index)}
          contentInsetAdjustmentBehavior="never"
          style={{ width: columns.reduce((sum, column) => sum + column.width, 0), flexGrow: 1 }}
          contentContainerStyle={{ paddingBottom: bottom + 24 }}
          ListHeaderComponent={line(rows[0]!, true)}
          stickyHeaderIndices={[0]}
          ListFooterComponent={more ? <T style={{ color: theme.muted, fontSize: 14, padding: 16 }}>Only the first 5,000 rows are shown. Save a copy to see them all.</T> : null}
          renderItem={({ item }) => line(item)}
        />
      </ScrollView>
    </View>
  )
}
