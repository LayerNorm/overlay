import React from 'react'
import { Linking, Pressable, StyleSheet, View } from 'react-native'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import type { FolderSaveAction, FolderSavesData } from '../../../../src/shared/agents/folder-saves'
import type { Theme } from '../../constants/theme'
import { fileSymbol } from '../../lib/fileKinds'
import { T } from '../shell/primitives'
import { Card, CardButton, cardInset } from './cards'

const SHOWN = 6
const TAG: Record<FolderSaveAction, string> = { created: 'New', updated: 'Updated', deleted: 'Deleted', saved_as_copy: 'Saved as a copy' }

/** What a reply saved back to Files, and the pull requests it opened (internal/develop/thread-folders.md). */
export function SavedCards({ data, theme, dark }: { data: FolderSavesData; theme: Theme; dark: boolean }) {
  return (
    <>
      {data.folders.map((folder) => <SavedFolder key={folder.folderId} folder={folder} theme={theme} dark={dark} />)}
      {data.pullRequests.map((pull) => (
        <Card key={pull.url} theme={theme}>
          <View style={{ flexDirection: 'row', gap: 11, alignItems: 'center' }}>
            <Image alt="" source="sf:arrow.triangle.pull" style={{ width: 20, height: 20 }} contentFit="contain" tintColor={theme.foreground as string} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T numberOfLines={2} style={{ color: theme.foreground, fontSize: 16, lineHeight: 21, fontFamily: 'GeistMedium' }}>{pull.title}</T>
              <T numberOfLines={1} style={{ color: theme.muted, fontSize: 14, lineHeight: 19 }}>{`${pull.repository} · pull request ${pull.number}`}</T>
            </View>
          </View>
          <View style={{ flexDirection: 'row' }}>
            <CardButton label="Open in GitHub" onPress={() => void Linking.openURL(pull.url).catch(() => undefined)} dark={dark} theme={theme} />
          </View>
        </Card>
      ))}
    </>
  )
}

function SavedFolder({ folder, theme, dark }: { folder: FolderSavesData['folders'][number]; theme: Theme; dark: boolean }) {
  const router = useRouter()
  if (!folder.saved.length && !folder.failed.length && !folder.skipped.length) return null
  const shown = folder.saved.slice(0, SHOWN)
  const more = folder.saved.length - shown.length
  const notes = [
    more ? `${more} more saved.` : '',
    folder.saved.some((item) => item.action === 'saved_as_copy') ? 'A copy was saved where the file changed in Files while the agent worked.' : '',
    ...folder.failed.map((item) => `${item.path || folder.folderName} wasn’t saved: ${item.reason}`),
    folder.skipped.length ? `${folder.skipped.length} left out: too large, too many, or changed in Files.` : '',
  ].filter(Boolean)
  return (
    <Card theme={theme}>
      <T style={{ color: theme.foreground, fontSize: 16, lineHeight: 21, fontFamily: 'GeistMedium' }}>
        {shown.length ? `Saved to ${folder.folderName}` : `Not saved to ${folder.folderName}`}
      </T>
      {shown.length ? (
        <View style={{ borderRadius: 16, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: cardInset(dark) }}>
          {shown.map((item, index) => {
            // A Markdown file is a note in Files, named without the ending.
            const name = item.path.slice(item.path.lastIndexOf('/') + 1)
            const open = item.fileId && item.action !== 'deleted' ? () => router.push({ pathname: '/file/[id]', params: { id: item.fileId! } }) : undefined
            return (
              <React.Fragment key={item.path}>
                {index ? <View style={{ height: StyleSheet.hairlineWidth, marginLeft: 42, backgroundColor: theme.border }} /> : null}
                <Pressable
                  accessibilityRole={open ? 'button' : 'text'}
                  accessibilityLabel={`${name}, ${TAG[item.action]}`}
                  disabled={!open}
                  onPress={open}
                  style={({ pressed }) => ({ minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 13, opacity: pressed ? 0.6 : 1 })}
                >
                  <Image alt="" source={`sf:${fileSymbol({ name })}`} style={{ width: 18, height: 18 }} contentFit="contain" tintColor={theme.muted as string} />
                  <T numberOfLines={1} style={{ flex: 1, color: theme.foreground, fontSize: 15.5 }}>{name.replace(/\.md$/i, '')}</T>
                  <T style={{ color: item.action === 'created' ? (dark ? '#4ade80' : '#15803d') : item.action === 'deleted' ? (dark ? '#f87171' : '#dc2626') : theme.muted, fontSize: 13 }}>{TAG[item.action]}</T>
                </Pressable>
              </React.Fragment>
            )
          })}
        </View>
      ) : null}
      {notes.length ? <T style={{ color: theme.muted, fontSize: 13.5, lineHeight: 19 }}>{notes.join('\n')}</T> : null}
    </Card>
  )
}
