import type { BrowserWindow } from 'electron'

/**
 * Where the Mac window buttons sit. `titlebar` is the 28px band older web pages leave above the app. `sidebar` puts
 * them in the sidebar header row, beside its title: the shell's 8px top gap plus half the 48px header, past the 60px
 * icon rail and the header's 12px inset.
 */
export const WINDOW_BUTTONS = {
  titlebar: { x: 14, y: 9 },
  sidebar: { x: 72, y: 26 },
} as const

export type WindowButtonsPlacement = keyof typeof WINDOW_BUTTONS

export function placeWindowButtons(window: BrowserWindow | null | undefined, placement: WindowButtonsPlacement): void {
  if (process.platform !== 'darwin' || !window || window.isDestroyed()) return
  window.setWindowButtonPosition(WINDOW_BUTTONS[placement])
}
