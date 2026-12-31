import React, { useMemo, useState } from 'react'
import { Pressable, View, type GestureResponderEvent } from 'react-native'
import { Link, type Href } from 'expo-router'
import { Image } from 'expo-image'
import Animated from 'react-native-reanimated'
import type { KnowledgeFile } from '@overlay/app-core'
import { useContentWidth } from '../../hooks/useContentWidth'
import { useTheme } from '../../hooks/useTheme'
import { hapticSelect } from '../../lib/haptics'
import { fileMeta, isFolder } from '../../lib/fileKinds'
import type { FileActions } from '../knowledge/FileActions'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import type { FilesLayout } from '../../hooks/useFilesLayout'
import { HoldMenu, openMenuAt } from '../motion/HoldMenu'
import { Press } from '../motion/Press'
import { useListGlide } from '../../hooks/useListGlide'
import { T } from '../shell/primitives'
import { Chips } from '../ui/Chips'
import { SwipeRow } from '../ui/SwipeRow'
import { FileThumb } from './FileThumb'
import { UploadCard } from './UploadCard'
import type { Upload } from './uploads'

const EDGE = 18
const CARD = 148
const RECENTS = 5

export type FileKind = 'all' | 'notes' | 'files' | 'outputs'
const KINDS = [{ value: 'all', label: 'All' }, { value: 'notes', label: 'Notes' }, { value: 'files', label: 'Files' }, { value: 'outputs', label: 'Outputs' }] as const
const EMPTY = { notes: 'No notes', files: 'No files', outputs: 'No outputs' } as const

export const kindOfFile = (file: KnowledgeFile): FileKind => (file.kind === 'note' ? 'notes' : file.kind === 'output' ? 'outputs' : 'files')

/** Everything in Files, or in one folder: what changed last with a look inside, the folders, then every file. */
export function FilesList({ files, folderId, query, kind, onKind, layout, onLayout, chosen, onChosen, upload, complete, onEnd, actions, onFolder, footer }: {
  files: KnowledgeFile[]
  folderId: string | null
  query: string
  kind: FileKind
  onKind: (kind: FileKind) => void
  layout: FilesLayout
  onLayout: (layout: FilesLayout) => void
  /** Ids of the chosen files while choosing several. */
  chosen: ReadonlySet<string> | null
  onChosen: (chosen: ReadonlySet<string> | null) => void
  upload: Upload | null
  /** Every file is here, so a folder's count is its real one. */
  complete: boolean
  onEnd: () => void
  actions: FileActions
  onFolder: (id: string) => void
  footer?: React.ReactNode
}) {
  const { theme } = useTheme()
  const width = useContentWidth()
  const [now] = useState(() => Date.now())
  const search = query.trim().toLowerCase()
  const glide = useListGlide(files.length > 0)
  const { folders, rows, counts } = useMemo(() => {
    const counts = new Map<string, number>()
    for (const file of files) if (file.parentId && !isFolder(file)) counts.set(file.parentId, (counts.get(file.parentId) ?? 0) + 1)
    const shown = files.filter((file) => (search ? file.name.toLowerCase().includes(search) : folderId ? file.parentId === folderId : true))
    return {
      counts,
      folders: kind !== 'all' ? [] : shown.filter((file) => isFolder(file) && (search || (file.parentId ?? null) === folderId)).sort((a, b) => a.name.localeCompare(b.name)),
      rows: shown.filter((file) => !isFolder(file) && (kind === 'all' || kindOfFile(file) === kind)).sort((a, b) => b.updatedAt - a.updatedAt),
    }
  }, [files, folderId, search, kind])
  const root = !folderId && !search
  const plain = root && kind === 'all' && !chosen
  const tiles = layout === 'tiles'
  const toggle = (file: KnowledgeFile) => {
    hapticSelect()
    const next = new Set(chosen)
    if (!next.delete(file._id)) next.add(file._id)
    onChosen(next)
  }
  const pick = (file: KnowledgeFile) => (chosen ? { on: chosen.has(file._id), toggle: () => toggle(file) } : undefined)
  const viewMenu = ({ nativeEvent: { pageX, pageY, locationY } }: GestureResponderEvent) => openMenuAt({ x: pageX, y: pageY - locationY + 40 }, [
    [tiles
      ? { label: 'Show as a list', icon: 'list.bullet', onPress: () => onLayout('list') }
      : { label: 'Show as tiles', icon: 'square.grid.2x2', onPress: () => onLayout('tiles') }],
    [{ label: 'Select', icon: 'checkmark.circle', onPress: () => onChosen(new Set()) }],
  ], 'right')
  const card = (width - EDGE * 2 - 10) / 2

  // Everything here glides, not only the files: a part that jumped would land on one still on its way.
  const header = (
    <>
      {upload ? <UploadCard upload={upload} /> : null}
      {files.length || kind !== 'all' ? (
        <Animated.View layout={glide} style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: EDGE, paddingBottom: 8 }}>
          <View style={{ flex: 1, overflow: 'hidden', marginLeft: -EDGE }}><View style={{ paddingLeft: EDGE }}><Chips options={KINDS} value={kind} onChange={onKind} gutter={EDGE} /></View></View>
          {chosen ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Stop selecting" hitSlop={8} onPress={() => onChosen(null)} style={({ pressed }) => ({ height: 40, justifyContent: 'center', paddingHorizontal: EDGE, opacity: pressed ? 0.5 : 1 })}>
              <T style={{ color: theme.foreground, fontFamily: 'GeistSemibold', fontSize: 16 }}>Done</T>
            </Pressable>
          ) : (
            <Pressable accessibilityRole="button" accessibilityLabel="View and select" hitSlop={8} onPress={viewMenu} style={({ pressed }) => ({ width: 56, height: 40, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}>
              <Image alt="" source="sf:ellipsis" contentFit="contain" tintColor={theme.foreground as string} style={{ width: 20, height: 20 }} />
            </Pressable>
          )}
        </Animated.View>
      ) : null}
      {plain && !tiles && rows.length ? (
        <Animated.ScrollView
          layout={glide} horizontal showsHorizontalScrollIndicator={false} snapToInterval={CARD + 12} decelerationRate="fast"
          style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 12, paddingHorizontal: EDGE, paddingTop: 2, paddingBottom: 6 }}
        >
          {rows.slice(0, RECENTS).map((file) => (
            <Animated.View key={file._id} layout={glide} style={{ width: CARD }}>
              <Held file={file} files={files} actions={actions} radius={18}>
                <OpenLink file={file} root={root} to={0.965}>
                  <Link.AppleZoom><View><FileThumb file={file} width={CARD} height={176} radius={18} /></View></Link.AppleZoom>
                  <T numberOfLines={1} style={{ color: theme.foreground, fontFamily: 'GeistMedium', fontSize: 14.5, marginTop: 9 }}>{file.name}</T>
                  <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13, marginTop: 2 }}>{fileMeta(file, now).split(',')[0]}</T>
                </OpenLink>
              </Held>
            </Animated.View>
          ))}
        </Animated.ScrollView>
      ) : null}
      {folders.length ? (
        <>
          <Label glide={glide}>Folders</Label>
          <Animated.View layout={glide} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: EDGE }}>
            {folders.map((folder) => {
              const count = counts.get(folder._id) ?? 0
              const said = !complete && !count ? 'Folder' : `${count}${complete ? '' : '+'} ${count === 1 && complete ? 'file' : 'files'}`
              const chosenHere = pick(folder)
              return (
                <Animated.View key={folder._id} layout={glide} style={{ width: card }}>
                  <HoldMenu groups={() => (chosenHere ? [] : actions.menu(folder, files))} radius={20}>
                    <Press
                      to={0.965} accessibilityLabel={`${folder.name}, folder, ${said}`} accessibilityHint={chosenHere ? undefined : 'Hold for more'}
                      accessibilityState={chosenHere ? { selected: chosenHere.on } : undefined} onPress={chosenHere?.toggle ?? (() => onFolder(folder._id))}
                      style={{ minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}
                    >
                      {chosenHere ? <Mark on={chosenHere.on} /> : <Image alt="" source="sf:folder" contentFit="contain" tintColor={theme.foreground as string} style={{ width: 23, height: 23 }} />}
                      <View style={{ flex: 1 }}>
                        <T numberOfLines={1} style={{ color: theme.foreground, fontFamily: 'GeistMedium', fontSize: 15.5 }}>{folder.name}</T>
                        <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>{said}</T>
                      </View>
                    </Press>
                  </HoldMenu>
                </Animated.View>
              )
            })}
          </Animated.View>
        </>
      ) : null}
      {rows.length && folders.length ? <Label glide={glide}>{root ? 'All files' : 'Files'}</Label> : rows.length && plain && !tiles ? <Label glide={glide}>All files</Label> : null}
    </>
  )
  const nothing = !rows.length && !folders.length && !upload
  return (
    <Animated.FlatList
      // The number of columns can't change in a list that is already there.
      key={layout}
      numColumns={tiles ? 2 : 1}
      columnWrapperStyle={tiles ? { gap: 12, paddingHorizontal: EDGE } : undefined}
      data={rows}
      keyExtractor={(file) => file._id}
      onEndReached={onEnd}
      onEndReachedThreshold={1.5}
      // While typing a search the results change too much at once to follow.
      itemLayoutAnimation={search ? undefined : glide}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={10}
      windowSize={7}
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ flexGrow: 1, paddingTop: 6, paddingBottom: chosen ? 240 : 40 }}
      ListHeaderComponent={header}
      ListEmptyComponent={nothing ? (
        <CreatureEmpty
          title={search ? 'No results' : kind !== 'all' ? EMPTY[kind] : folderId ? 'Nothing here yet' : 'No files yet'}
          detail={search ? 'Try another name.' : kind === 'notes' ? 'Tap + to write one.' : kind === 'outputs' ? 'Pictures, videos and files your agents make show up here.' : folderId ? 'Tap + to add a file.' : 'Files you upload and files your agents make show up here.'}
          shape="cloud" color="#2563eb"
        />
      ) : null}
      ListFooterComponent={footer ? <>{footer}</> : null}
      renderItem={({ item }) => tiles
        ? <FileTile file={item} files={files} actions={actions} root={root} meta={fileMeta(item, now)} width={(width - EDGE * 2 - 12) / 2} chosen={pick(item)} />
        : <FileRow file={item} files={files} actions={actions} root={root} meta={fileMeta(item, now)} chosen={pick(item)} />}
    />
  )
}

function Label({ glide, children }: { glide: ReturnType<typeof useListGlide>; children: string }) {
  const { theme } = useTheme()
  return (
    <Animated.View layout={glide} style={{ paddingHorizontal: EDGE, paddingTop: 20, paddingBottom: 7 }}>
      <T accessibilityRole="header" style={{ color: theme.muted, fontFamily: 'GeistMedium', fontSize: 14 }}>{children}</T>
    </Animated.View>
  )
}

type Chosen = { on: boolean; toggle: () => void }
type FileProps = { file: KnowledgeFile; files: KnowledgeFile[]; actions: FileActions; root: boolean; meta: string; chosen?: Chosen }

function Mark({ on }: { on: boolean }) {
  const { theme } = useTheme()
  return <Image alt="" source={`sf:${on ? 'checkmark.circle.fill' : 'circle'}`} contentFit="contain" tintColor={(on ? theme.foreground : theme.muted) as string} style={{ width: 23, height: 23 }} />
}

function FileRow({ file, files, actions, root, meta, chosen }: FileProps) {
  const { theme } = useTheme()
  const style = { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: EDGE } as const
  const words = (
    <View style={{ flex: 1, gap: 2 }}>
      <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 17 }}>{file.name}</T>
      <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14 }}>{meta}</T>
    </View>
  )
  if (chosen) {
    return (
      <Press to={0.985} accessibilityRole="checkbox" accessibilityLabel={`${file.name}, ${meta}`} accessibilityState={{ checked: chosen.on }} onPress={chosen.toggle} style={style}>
        <Mark on={chosen.on} />
        <FileThumb file={file} width={46} radius={12} />
        {words}
      </Press>
    )
  }
  return (
    <SwipeRow
      trailing={[
        { label: 'Delete', icon: 'trash', destructive: true, removes: true, onPress: () => actions.remove(file) },
        ...(actions.canMove(file, files) ? [{ label: 'Move', icon: 'folder', onPress: () => actions.chooseFolder([file]) }] : []),
      ]}
    >
      <Held file={file} files={files} actions={actions}>
        <OpenLink file={file} root={root} label={`${file.name}, ${meta}`} to={0.985} style={style}>
          <Link.AppleZoom><View><FileThumb file={file} width={46} radius={12} /></View></Link.AppleZoom>
          {words}
        </OpenLink>
      </Held>
    </SwipeRow>
  )
}

function FileTile({ file, files, actions, root, meta, width, chosen }: FileProps & { width: number }) {
  const { theme } = useTheme()
  const thumb = <FileThumb file={file} width={width} height={Math.round(width * 0.86)} radius={18} />
  const words = (
    <>
      <T numberOfLines={1} style={{ color: theme.foreground, fontFamily: 'GeistMedium', fontSize: 15, marginTop: 9 }}>{file.name}</T>
      <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13, marginTop: 1 }}>{meta}</T>
    </>
  )
  return (
    <View style={{ width, paddingTop: 6, paddingBottom: 14 }}>
      {chosen ? (
        <Press to={0.965} accessibilityRole="checkbox" accessibilityLabel={`${file.name}, ${meta}`} accessibilityState={{ checked: chosen.on }} onPress={chosen.toggle}>
          <View>
            {thumb}
            <View style={{ position: 'absolute', top: 10, right: 10, borderRadius: 12, backgroundColor: theme.background }}><Mark on={chosen.on} /></View>
          </View>
          {words}
        </Press>
      ) : (
        <Held file={file} files={files} actions={actions} radius={18}>
          <OpenLink file={file} root={root} label={`${file.name}, ${meta}`} to={0.965}>
            <Link.AppleZoom><View>{thumb}</View></Link.AppleZoom>
            {words}
          </OpenLink>
        </Held>
      )}
    </View>
  )
}

/** Opens the file out of its picture. `all` tells a photo's page to swipe through every photo, not one folder's. */
function OpenLink({ file, root, label, to, style, children }: {
  file: KnowledgeFile; root: boolean; label?: string; to: number; style?: React.ComponentProps<typeof Press>['style']; children: React.ReactNode
}) {
  const href = (file.kind === 'note'
    ? { pathname: '/note/[id]', params: { id: file._id } }
    : { pathname: '/file/[id]', params: root ? { id: file._id, list: 'all' } : { id: file._id } }) satisfies Href
  return (
    <Link href={href} asChild>
      <Press to={to} accessibilityLabel={label ?? file.name} accessibilityHint="Hold for more" style={style}>{children}</Press>
    </Link>
  )
}

/** Hold a file for its actions and a larger look at it. */
function Held({ file, files, actions, radius, children }: { file: KnowledgeFile; files: KnowledgeFile[]; actions: FileActions; radius?: number; children: React.ReactNode }) {
  const { theme } = useTheme()
  const width = useContentWidth() - 32
  const open = () => actions.open(file)
  return (
    <HoldMenu
      groups={() => actions.menu(file, files)} radius={radius} background={theme.background as string}
      // The copy that is lifted is drawn outside the pages, where a link can't work, so it is a picture of the file.
      peek={{ height: 300, onPress: open, content: () => <FileThumb file={file} width={width} height={300} radius={30} /> }}
    >
      {children}
    </HoldMenu>
  )
}
