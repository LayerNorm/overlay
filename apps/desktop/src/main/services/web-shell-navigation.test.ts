import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { expect, test, vi } from 'vitest'
import { loadWebShell } from './web-shell'

const open = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ shell: { openExternal: open } }))
vi.mock('./security/server-profile-service', () => ({ serverProfileService: { getActiveOrigin: () => 'https://overlay.example' } }))
vi.mock('./security/native-auth-service', () => ({ startNativeSignIn: vi.fn() }))

test('a missed content link never replaces the desktop conversation', () => {
  const webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() })
  loadWebShell({ webContents, loadURL: async () => {} } as unknown as BrowserWindow)
  const preventDefault = vi.fn()
  webContents.emit('will-navigate', { preventDefault }, 'https://overlay.example/app/agents')
  expect(preventDefault).not.toHaveBeenCalled()
  for (const [event, path] of [['will-navigate', 'files'], ['will-redirect', 'outputs']] as const) {
    const url = 'https://overlay.example/api/v1/' + path + '/abc/content?video=1'
    webContents.emit(event, { preventDefault }, url)
    expect(open).toHaveBeenCalledWith(url)
  }
  expect(preventDefault).toHaveBeenCalledTimes(2)
  webContents.emit('destroyed')
})
