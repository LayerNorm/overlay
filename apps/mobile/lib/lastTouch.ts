import type { GestureResponderEvent } from 'react-native'

let last: { x: number; y: number; at: number } | null = null

/** On the app's root view, so a dialog can open from the button that asked for it. */
export function noteTouch(event: GestureResponderEvent) {
  last = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY, at: Date.now() }
}

/** Where the finger last went down, or nothing when that was too long ago to be what asked. */
export function recentTouch(now = Date.now()): { x: number; y: number } | null {
  return last && now - last.at < 1_500 ? { x: last.x, y: last.y } : null
}
