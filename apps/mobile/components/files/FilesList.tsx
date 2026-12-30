import React, { useMemo, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Link, type Href } from 'expo-router'
import { Image } from 'expo-image'
import Animated from 'react-native-reanimated'
import type { KnowledgeFile } from '@overlay/app-core'
import { useContentWidth } from '../../hooks/useContentWidth'
import { useTheme } from '../../hooks/useTheme'
import { fileMeta } from '../../lib/fileKinds'
import type { FileActions } from '../knowledge/FileActions'
import { CreatureEmpty } from '../creatures/CreatureEmpty'
import { HoldMenu } from '../motion/HoldMenu'
import { Press } from '../motion/Press'
import { useListGlide } from '../../hooks/useListGlide'
import { T } from '../shell/primitives'
import { SwipeRow } from '../ui/SwipeRow'
import { FileThumb } from './FileThumb'

const EDGE = 18
const CARD = 148
const RECENTS = 5

export const isFolder = (file: KnowledgeFile): boolean => file.type === 'folder' || file.kind === 'folder'

/** Everything in Files, or in one folder: what changed last with a look inside, the folders, then every file. */
export function FilesList({ files, folderId, query, uploading, actions, onFolder, footer }: {
  files: KnowledgeFile[]
  folderId: string | null
  query: string
  /** Name of a file on its way up. */
  uploading?: string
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
      folders: shown.filter((file) => isFolder(file) && (search || file.parentId === folderId)).sort((a, b) => a.name.localeCompare(b.name)),
      rows: shown.filter((file) => !isFolder(file)).sort((a, b) => b.updatedAt - a.updatedAt),
    }
  }, [files, folderId, search])
  const root = !folderId && !search
  const card = (width - EDGE * 2 - 10) / 2

  const header = (
    <>
      {root && rows.length ? (
        <Animated.ScrollView
          horizontal showsHorizontalScrollIndicator={false} snapToInterval={CARD + 12} decelerationRate="fast"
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
          <Label>Folders</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, paddingHorizontal: EDGE }}>
            {folders.map((folder) => {
              const count = counts.get(folder._id) ?? 0
              const said = `${count} ${count === 1 ? 'file' : 'files'}`
              return (
                <Animated.View key={folder._id} layout={glide} style={{ width: card }}>
                  <HoldMenu groups={() => actions.menu(folder, files)} radius={20}>
                    <Press
                      to={0.965} accessibilityLabel={`${folder.name}, folder, ${said}`} accessibilityHint="Hold for more" onPress={() => onFolder(folder._id)}
                      style={{ minHeight: 62, flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderCurve: 'continuous', backgroundColor: theme.surfaceSubtle }}
                    >
                      <Image alt="" source="sf:folder" contentFit="contain" tintColor={theme.foreground as string} style={{ width: 23, height: 23 }} />
                      <View style={{ flex: 1 }}>
                        <T numberOfLines={1} style={{ color: theme.foreground, fontFamily: 'GeistMedium', fontSize: 15.5 }}>{folder.name}</T>
                        <T numberOfLines={1} style={{ color: theme.muted, fontSize: 13 }}>{said}</T>
                      </View>
                    </Press>
                  </HoldMenu>
                </Animated.View>
              )
            })}
          </View>
        </>
      ) : null}
      {rows.length && (root || folders.length) ? <Label>{root ? 'All files' : 'Files'}</Label> : null}
      {uploading ? (
        <View accessible accessibilityLiveRegion="polite" accessibilityLabel={`Uploading ${uploading}`} style={{ minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: EDGE }}>
          <View style={{ width: 46, height: 46, borderRadius: 12, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceSubtle }}>
            <ActivityIndicator color={theme.muted} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 17 }}>{uploading}</T>
            <T style={{ color: theme.muted, fontSize: 14 }}>Uploading…</T>
          </View>
        </View>
      ) : null}
    </>
  )
  const nothing = !rows.length && !folders.length && !uploading
  return (
    <Animated.FlatList
      data={rows}
      keyExtractor={(file) => file._id}
      // While typing a search the results change too much at once to follow.
      itemLayoutAnimation={search ? undefined : glide}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={10}
      windowSize={7}
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={{ flexGrow: 1, paddingTop: 6, paddingBottom: 40 }}
      ListHeaderComponent={header}
      ListEmptyComponent={nothing ? (
        <CreatureEmpty
          title={search ? 'No results' : folderId ? 'Nothing here yet' : 'No files yet'}
          detail={search ? 'Try another name.' : folderId ? 'Tap + to add a file.' : 'Files you upload and files your agents make show up here.'}
          shape="cloud" color="#2563eb"
        />
      ) : null}
      ListFooterComponent={footer ? <>{footer}</> : null}
      renderItem={({ item }) => <FileRow file={item} files={files} actions={actions} root={root} meta={fileMeta(item, now)} />}
    />
  )
}

function Label({ children }: { children: string }) {
  const { theme } = useTheme()
  return <T accessibilityRole="header" style={{ color: theme.muted, fontFamily: 'GeistMedium', fontSize: 14, paddingHorizontal: EDGE, paddingTop: 20, paddingBottom: 7 }}>{children}</T>
}

function FileRow({ file, files, actions, root, meta }: { file: KnowledgeFile; files: KnowledgeFile[]; actions: FileActions; root: boolean; meta: string }) {
  const { theme } = useTheme()
  const move = actions.canMove(file, files)
  return (
    <SwipeRow
      trailing={[
        { label: 'Delete', icon: 'trash', destructive: true, removes: true, onPress: () => actions.remove(file) },
        ...(move ? [{ label: 'Move', icon: 'folder', onPress: () => actions.chooseFolder(file) }] : []),
      ]}
    >
      <Held file={file} files={files} actions={actions}>
        <OpenLink file={file} root={root} label={`${file.name}, ${meta}`} to={0.985} style={{ minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: EDGE }}>
          <Link.AppleZoom><View><FileThumb file={file} width={46} radius={12} /></View></Link.AppleZoom>
          <View style={{ flex: 1, gap: 2 }}>
            <T numberOfLines={1} style={{ color: theme.foreground, fontSize: 17 }}>{file.name}</T>
            <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14 }}>{meta}</T>
          </View>
        </OpenLink>
      </Held>
    </SwipeRow>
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
