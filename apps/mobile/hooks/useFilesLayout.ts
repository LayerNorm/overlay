import AsyncStorage from '@react-native-async-storage/async-storage'
import { createStore } from '../lib/store'

export type FilesLayout = 'list' | 'tiles'
const KEY = 'overlay_files_layout'
const layout = createStore<FilesLayout>('list')
void AsyncStorage.getItem(KEY).then((saved) => { if (saved === 'tiles') layout.set('tiles') }).catch(() => undefined)

/** Files as a list or as tiles, everywhere in Files and the next time too. */
export function useFilesLayout(): [FilesLayout, (next: FilesLayout) => void] {
  return [layout.use(), (next) => {
    layout.set(next)
    void AsyncStorage.setItem(KEY, next).catch(() => undefined)
  }]
}
