import { BrowserWindow, Tray, nativeImage, screen, type NativeImage } from 'electron'
import { loadWebShell, remotePreferences } from './web-shell'
import { emitDesktopEvent } from './desktop-events'

/**
 * The question card over every app: a small always-on-top panel in the bottom-right corner of the screen the person
 * is using, plus a menu-bar count of what still needs them. It never takes focus when it appears, so typing elsewhere
 * is never interrupted; clicking into it focuses it like any panel.
 */
const WIDTH = 400
const MARGIN = 16
let window: BrowserWindow | null = null
let tray: Tray | null = null
let height = 320
let quitting = false

function place(target: BrowserWindow): void {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const fitted = Math.min(height, area.height - MARGIN * 2)
  target.setBounds({
    x: area.x + area.width - WIDTH - MARGIN,
    y: area.y + area.height - fitted - MARGIN,
    width: WIDTH,
    height: fitted,
  })
}

function get(): BrowserWindow {
  if (window && !window.isDestroyed()) return window
  const created = new BrowserWindow({
    width: WIDTH,
    height,
    title: 'Overlay',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    alwaysOnTop: true,
    show: false,
    webPreferences: remotePreferences(),
  })
  window = created
  // Without skipTransformProcessType, macOS hides Overlay from the Dock and can switch the person's Space.
  created.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  loadWebShell(created, '/app/attention')
  created.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    created.hide()
  })
  created.on('closed', () => { if (window === created) window = null })
  return created
}

/** A ring the menu bar tints for light and dark, like the system's own icons. */
function trayIcon(): NativeImage {
  const size = 32
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const radius = Math.hypot(x - 15.5, y - 15.5)
      const alpha = Math.max(0, Math.min(1, 1 - Math.abs(radius - 10) / 2.4))
      pixels.writeUInt32LE((Math.round(alpha * 255) << 24) >>> 0, (y * size + x) * 4)
    }
  }
  const image = nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 })
  image.setTemplateImage(true)
  return image
}

export const attentionPanel = {
  show(): void {
    const target = get()
    place(target)
    if (!target.isVisible()) target.showInactive()
  },
  hide(): void {
    if (window && !window.isDestroyed()) window.hide()
  },
  fit(next: number): void {
    height = next
    if (window && !window.isDestroyed() && window.isVisible()) place(window)
  },
  setCount(count: number): void {
    if (process.platform !== 'darwin') return
    if (count === 0) {
      tray?.destroy()
      tray = null
      return
    }
    if (!tray) {
      tray = new Tray(trayIcon())
      tray.setToolTip('Overlay: waiting on you')
      tray.on('click', () => {
        attentionPanel.show()
        emitDesktopEvent('attention.reopen', undefined)
      })
    }
    tray.setTitle(String(count), { fontType: 'monospacedDigit' })
  },
  closeAll(): void {
    tray?.destroy()
    tray = null
    if (window && !window.isDestroyed()) window.destroy()
    window = null
  },
  quitting(): void {
    quitting = true
  },
}
