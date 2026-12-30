import React, { useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { memoryImportStatus } from '../../../../src/shared/knowledge/memory-list'
import { useTheme } from '../../hooks/useTheme'
import type { MemoryImport } from '../../services/memoryService'
import { T } from '../shell/primitives'

function SmallButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { theme } = useTheme()
  return (
    <Pressable accessibilityRole="button" hitSlop={6} onPress={onPress} style={({ pressed }) => ({ height: 36, borderRadius: 18, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: theme.surfaceMuted, opacity: pressed ? 0.6 : 1 })}>
      <T style={{ color: theme.foreground, fontSize: 15, fontFamily: 'GeistMedium' }}>{label}</T>
    </Pressable>
  )
}

/** How an import is going. It runs on the server, so this only shows it. */
export function MemoryImportCard({ row, viewing, onView, onUndo, onDismiss, onUpgrade }: {
  row: MemoryImport
  /** The list shows only what this import added. */
  viewing: boolean
  onView: () => void
  onUndo: () => void
  onDismiss: () => void
  onUpgrade: () => void
}) {
  const { theme } = useTheme()
  const [now, setNow] = useState(() => Date.now())
  const waiting = row.state === 'waiting'
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [waiting])
  const { title, detail } = memoryImportStatus(row, now)
  const over = row.state === 'done' || row.state === 'full'
  return (
    <View style={{ borderRadius: 22, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle, padding: 16, gap: 12 }}>
      <View accessible accessibilityLiveRegion="polite">
        <T style={{ color: theme.foreground, fontSize: 16.5, lineHeight: 22, fontFamily: 'GeistMedium' }}>{title}</T>
        {detail ? <T style={{ color: theme.muted, fontSize: 14, lineHeight: 20 }}>{detail}</T> : null}
      </View>
      {over ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {row.state === 'full' ? <SmallButton label="Upgrade" onPress={onUpgrade} /> : row.added ? <SmallButton label={viewing ? 'Show all' : 'View'} onPress={onView} /> : null}
          {row.added ? <SmallButton label="Undo" onPress={onUndo} /> : null}
          <SmallButton label="Dismiss" onPress={onDismiss} />
        </View>
      ) : (
        <View accessibilityRole="progressbar" accessibilityLabel="Adding your memories" accessibilityValue={{ min: 0, max: row.pieces, now: row.piecesDone }} style={{ height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: theme.border }}>
          <View style={{ height: 4, borderRadius: 2, width: `${row.pieces ? Math.max(3, (row.piecesDone / row.pieces) * 100) : 3}%`, backgroundColor: theme.foreground }} />
        </View>
      )}
    </View>
  )
}
