import React, { useState } from 'react'
import { Alert } from 'react-native'
import { Stack } from 'expo-router'
import { useFileImageSource } from '../../hooks/useFileImageSource'
import { useTheme } from '../../hooks/useTheme'
import { cacheFileFromUrl, shareCachedFile } from '../../lib/cachedFile'
import { openedItem } from '../../lib/openedItem'
import { FilePageError } from './FilePageError'
import { NativeFileView } from './FileViewers'
import { PhotoPager } from './PhotoPager'
import { SheetView } from './SheetView'

/** A photo or file from a message, filling its own page. */
export function OpenedItemPage({ item: key }: { item: string | undefined }) {
  const { theme } = useTheme()
  const [item] = useState(() => openedItem(key))
  const source = useFileImageSource(item?.url)
  if (!item || !source) return <FilePageError theme={theme} text="This is no longer open. Go back and tap it again." />
  const picture = !item.mimeType || item.mimeType.startsWith('image/')
  const load = () => cacheFileFromUrl(source, item.name)
  return (
    <>
      <Stack.Screen options={{ title: item.name }} />
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="square.and.arrow.up"
          accessibilityLabel="Save or send a copy"
          onPress={() => void load().then(shareCachedFile).catch(() => Alert.alert('Could not get this file', 'Check your connection and try again.'))}
        />
      </Stack.Toolbar>
      {picture ? <PhotoPager photos={[{ id: 'item', url: item.url, name: item.name }]} start="item" /> : /\.(csv|tsv)$/i.test(item.name) ? <SheetView name={item.name} load={load} theme={theme} />
        : <NativeFileView load={load} theme={theme} />}
    </>
  )
}
