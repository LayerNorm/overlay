import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import { Image } from 'expo-image'
import type { KnowledgeFile } from '@overlay/app-core'
import { useFileImageSource } from '../../hooks/useFileImageSource'
import { useTheme } from '../../hooks/useTheme'
import { isAmount, parseSheet } from '../../lib/csv'
import { fileSymbol, fileTypeLabel } from '../../lib/fileKinds'
import { canPreviewText, loadedPreview, loadPreview } from '../../lib/fileText'
import { T } from '../shell/primitives'

/** Photos are only stored at full size, so a very large one shows its symbol instead. */
const PHOTO_BYTES = 15_000_000
/** Previews are the file's own page, made as small as the thumbnail. */
const PAGE = 402

/** Markdown read at a glance, without its signs. */
const withoutMarks = (text: string) => text.replace(/^\s{0,3}#{1,6}\s+/gm, '').replace(/^(\s*)[-*+]\s+/gm, '$1• ').replace(/(\*\*|__|`)(.+?)\1/g, '$2')

/** What a file looks like, small: the photo, the first lines of a document, the corner of a sheet, or a symbol. */
export function FileThumb({ file, width, height = width, radius }: { file: KnowledgeFile; width: number; height?: number; radius: number }) {
  const { theme, isDark } = useTheme()
  const label = fileTypeLabel(file)
  const sheet = /\.(csv|tsv)$/i.test(file.name)
  const photo = label === 'Photo' && Boolean(file.downloadUrl) && (file.sizeBytes ?? 0) <= PHOTO_BYTES
  const readable = !photo && (file.kind === 'note' || sheet || /\.(md|txt)$/i.test(file.name)) && canPreviewText(file)
  const source = useFileImageSource(photo ? file.downloadUrl : undefined)
  const [failed, setFailed] = useState(false)
  const [fetched, setFetched] = useState<{ key: string; text: string }>()
  const key = `${file._id}:${file.updatedAt}`
  const here = readable ? loadedPreview(file) : undefined
  const missing = readable && here === undefined
  useEffect(() => {
    if (!missing) return
    return loadPreview(file, (text) => setFetched({ key, text }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, key])
  const text = here ?? (fetched?.key === key ? fetched.text : undefined)
  const scale = width / PAGE
  return (
    <View
      accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
      style={{ width, height, borderRadius: radius, borderCurve: 'continuous', overflow: 'hidden', borderWidth: photo && !failed ? 0 : 1, borderColor: theme.border, backgroundColor: isDark ? theme.surfaceSubtle : theme.surfaceElevated }}
    >
      {photo && source && !failed ? (
        <Image alt="" source={source} recyclingKey={file._id} contentFit="cover" transition={120} onError={() => setFailed(true)} style={{ flex: 1, backgroundColor: theme.surfaceSubtle }} />
      ) : text?.trim() ? (
        sheet ? <SheetCorner text={text} width={width} height={height} scale={scale} /> : <PageTop title={file.kind === 'note' ? file.name : ''} text={/\.txt$/i.test(file.name) ? text : withoutMarks(text)} scale={scale} small={width < 80} />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Image alt="" source={`sf:${fileSymbol(file)}`} contentFit="contain" tintColor={theme.muted as string} style={{ width: Math.min(40, width * 0.46), height: Math.min(40, width * 0.46) }} />
        </View>
      )}
    </View>
  )
}

function PageTop({ title, text, scale, small }: { title: string; text: string; scale: number; small: boolean }) {
  const { theme } = useTheme()
  return (
    <View style={{ paddingHorizontal: 30 * scale, paddingTop: 30 * scale }}>
      {title ? <T allowFontScaling={false} numberOfLines={2} style={{ color: theme.foreground, fontFamily: 'GeistSemibold', fontSize: 30 * scale, lineHeight: 36 * scale, marginBottom: 12 * scale }}>{title}</T> : null}
      <T allowFontScaling={false} style={{ color: theme.foreground, fontSize: 17 * scale, lineHeight: 26 * scale }}>{text.slice(0, small ? 260 : 900)}</T>
    </View>
  )
}

function SheetCorner({ text, width, height, scale }: { text: string; width: number; height: number; scale: number }) {
  const { theme } = useTheme()
  const line = 40 * scale
  const rows = parseSheet(text, 24).rows.filter((row) => row.raw.trim()).slice(0, Math.ceil(height / line))
  const columns = Math.min(4, Math.max(1, ...rows.map((row) => row.cells.length)))
  return (
    <View style={{ paddingHorizontal: 14 * scale, paddingTop: 12 * scale, width }}>
      {rows.map((row, at) => (
        <View key={at} style={{ height: line, flexDirection: 'row', alignItems: 'center', borderBottomWidth: scale, borderBottomColor: theme.border }}>
          {Array.from({ length: columns }, (_, column) => (
            <T
              key={column} allowFontScaling={false} numberOfLines={1}
              style={{ flex: column ? 1 : 1.3, paddingHorizontal: 6 * scale, fontSize: 15 * scale, color: column ? theme.muted : theme.foreground, textAlign: isAmount(row.cells[column] ?? '') ? 'right' : 'left', fontFamily: column ? 'Geist' : 'GeistMedium' }}
            >
              {row.cells[column] ?? ''}
            </T>
          ))}
        </View>
      ))}
    </View>
  )
}
