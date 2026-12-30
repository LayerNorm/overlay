import AsyncStorage from '@react-native-async-storage/async-storage'
import { createStore } from '../lib/store'

export const workLayouts = ['List', 'Board', 'Timeline'] as const
export type WorkLayout = (typeof workLayouts)[number]

const KEY = 'overlay_work_layout'
const layout = createStore<WorkLayout>('List')
void AsyncStorage.getItem(KEY).then((saved) => {
  const known = workLayouts.find((item) => item === saved)
  if (known) layout.set(known)
}).catch(() => undefined)

/** Work as a list, a board or a timeline, and the same the next time. */
export function useWorkLayout(): [WorkLayout, (next: WorkLayout) => void] {
  return [layout.use(), (next) => {
    layout.set(next)
    void AsyncStorage.setItem(KEY, next).catch(() => undefined)
  }]
}
