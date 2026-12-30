import {
  app,
  BrowserWindow,
  autoUpdater as systemUpdater,
  ipcMain,
  powerMonitor,
  Notification,
  nativeImage,
  desktopCapturer,
  screen,
  session,
  systemPreferences
} from 'electron'
import { startChromeLocal, chromeLocal } from './chrome-local'
import { resolveEmbeddedHostRuntime } from './embedded-host-config'
import { supportsCapability, supportsMethod } from './platform-support'
import { autoUpdater } from 'electron-updater'
import {
  BRIDGE_CHANNEL,
  BRIDGE_VERSION,
  capabilities,
  isTrustedFrame,
  methodSchemas,
  type Method,
  type Input,
  type Results,
  type UpdateStatus
} from '@overlay/desktop-bridge'
import {
  getWebShellOrigin,
  startWebShellSignIn,
  getMainWindow,
  remoteWindows,
  panelWindows,
  openExternally,
  WEB_SHELL_PARTITION
} from './web-shell'
import { emitDesktopEvent } from './desktop-events'
import { attentionPanel } from './attention-panel'
import { embeddedHostService } from './embedded-host-service'
import {
  LocalComputerPreference,
  ensureLocalComputerWorkFolder,
  localComputerEnvironmentId,
  localComputerHome,
  localComputerName,
  localComputerPermissions,
  localComputerWorkFolder,
  requestLocalComputerPermission,
  type LocalComputerSystem
} from './local-computer'
import { cancelPendingNativeAuth } from './security/native-auth-service'
import { safeStorageService } from './security/safe-storage-service'
import { localSetupService } from './local-setup-service'
import { localChatsService } from './local-chats-service'
import { folderAllowed, privateThreadsService, rememberChosenFolder } from './private-threads-service'
import { openLocalFile } from './local-file-open'
import { configureDiagnostics } from './sentry'
import { settingsService } from './settings-service'
import { isAllowedStableUpgrade } from './auto-updater-policy'

let update: UpdateStatus = {
  state: app.isPackaged ? 'idle' : 'development',
  message: app.isPackaged ? undefined : 'Updates are available in the installed app.'
}
let lastSessionCheck = 0
let sessionAuthenticated = false
let activeCalls = 0
// Electron notification interaction handlers need a live object after show resolves.
const deliveredNotifications = new Set<Notification>()
function clearNotifications(): void {
  for (const notification of deliveredNotifications) notification.close()
  deliveredNotifications.clear()
}
async function authenticated(): Promise<void> {
  if (Date.now() - lastSessionCheck > 5000) {
    const response = await session
      .fromPartition(WEB_SHELL_PARTITION)
      .fetch(`${getWebShellOrigin()}/api/auth/session`, {
        redirect: 'error',
        signal: AbortSignal.timeout(15_000)
      })
    sessionAuthenticated = response.ok && (await response.json()).authenticated === true
    lastSessionCheck = Date.now()
  }
  if (!sessionAuthenticated) throw new Error('Sign in to Overlay first.')
}
function setUnreadBadge(count: number): void {
  if (process.platform !== 'win32') {
    app.setBadgeCount(count)
    return
  }
  // Windows uses a taskbar overlay instead of Electron's Dock badge API.
  const window = getMainWindow()
  if (!window) return
  if (!count) {
    window.setOverlayIcon(null, '')
    return
  }
  const size = 16
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const radius = Math.hypot(x - 7.5, y - 7.5)
      if (radius > 7.5) continue
      // Opaque red with a white border in Electron's BGRA bitmap format.
      pixels.writeUInt32LE(radius < 6 ? 0xffdc2626 : 0xffffffff, (y * size + x) * 4)
    }
  }
  const icon = nativeImage.createFromBitmap(pixels, { width: size, height: size })
  window.setOverlayIcon(icon, count === 1 ? '1 unread notification' : count + ' unread notifications')
}

export function clearNativeSession(): void {
  lastSessionCheck = 0
  sessionAuthenticated = false
  cancelPendingNativeAuth()
  safeStorageService.clearAuthSession()
  embeddedHostService.stopImmediately()
  // Private threads stay on disk for their account; only their runs stop.
  privateThreadsService.stopAll()
  // Signing out stops this computer serving tools until the user turns it on again.
  try { localComputerPreference().keepAvailable = false } catch { /* best effort */ }
  attentionPanel.closeAll()
  clearNotifications()
  setUnreadBadge(0)
}
const localComputerPreference = () => LocalComputerPreference.in(app.getPath('userData'))
function localComputerSystem(): LocalComputerSystem {
  return {
    platform: process.platform,
    isTrustedAccessibilityClient: (prompt) => systemPreferences.isTrustedAccessibilityClient(prompt),
    getMediaAccessStatus: (media) => systemPreferences.getMediaAccessStatus(media),
    openExternal: async (url) => (await import('electron')).shell.openExternal(url),
    probeScreenCapture: async () => {
      await (await import('electron')).desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
    }
  }
}
function localComputerStatus(): Results['localComputer.status'] {
  const host = embeddedHostService.getStatus()
  return {
    hostState: host.state,
    localTools: host.localTools,
    verificationPhrase: host.verificationPhrase,
    keepAvailable: localComputerPreference().keepAvailable,
    homeDirectory: localComputerHome(),
    computerName: localComputerName(),
    environmentId: localComputerEnvironmentId(embeddedHostService.stateDirectory()),
    workFolder: localComputerWorkFolder(),
    permissions: localComputerPermissions(localComputerSystem())
  }
}
/** Set when the person stops the host from Settings; cleared when they start it again or the app restarts. */
let localComputerStoppedByUser = false
const LOCAL_COMPUTER_WATCH_MS = 10_000
let localComputerWatch: NodeJS.Timeout | null = null

/**
 * While Overlay is open and signed in, a computer connected earlier always serves local tools:
 * the saved host starts, and restarts if it exits, after sleep, or after a network change.
 */
export async function resumeLocalComputer(): Promise<void> {
  if (localComputerStoppedByUser) return
  if (!embeddedHostService.savedLocalToolsConfig()) return
  const state = embeddedHostService.getStatus().state
  if (state === 'running' || state === 'starting' || state === 'stopping') return
  try {
    await authenticated()
    await embeddedHostService.resumeLocalTools()
  } catch {
    // Signed out or offline: the next check tries again.
  }
}

/** Starts the host now and keeps checking it while the app runs. */
export function watchLocalComputer(): void {
  if (localComputerWatch) return
  void resumeLocalComputer()
  localComputerWatch = setInterval(() => void resumeLocalComputer(), LOCAL_COMPUTER_WATCH_MS)
  localComputerWatch.unref()
  const recheck = () => { lastSessionCheck = 0; void resumeLocalComputer() }
  powerMonitor.on('resume', recheck)
  powerMonitor.on('unlock-screen', recheck)
}
function updateStatus(value: UpdateStatus): void {
  update = value
  emitDesktopEvent('updates.status', value)
}
export function initializeUpdates(): void {
  if (!app.isPackaged || !supportsCapability(process.platform, 'updates')) return
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowPrerelease = false
  autoUpdater.channel = 'latest'
  // Setting the channel turns downgrades on, so this comes after it.
  autoUpdater.allowDowngrade = false
  autoUpdater.on('checking-for-update', () => updateStatus({ state: 'checking' }))
  autoUpdater.on('update-not-available', () => updateStatus({ state: 'current' }))
  autoUpdater.on('update-available', (info) => {
    if (!isAllowedStableUpgrade(app.getVersion(), info.version)) {
      updateStatus({ state: 'error', message: 'Update metadata was rejected.' })
      return
    }
    updateStatus({ state: 'downloading', version: info.version })
    void autoUpdater
      .downloadUpdate()
      .catch(() => updateStatus({ state: 'error', message: 'Update download failed.' }))
  })
  autoUpdater.on('download-progress', (progress) =>
    updateStatus({ state: 'downloading', percent: progress.percent })
  )
  autoUpdater.on('update-downloaded', (info) =>
    updateStatus({ state: 'downloaded', version: info.version })
  )
  autoUpdater.on('error', () =>
    updateStatus({ state: 'error', message: 'Could not check for updates.' })
  )
  const check = () => void autoUpdater.checkForUpdates().catch(() => {})
  setTimeout(check, 3000)
  setInterval(check, 10 * 60 * 1000).unref()
}
async function chooseFolder(why?: string): Promise<{ path: string } | null> {
  const { dialog } = await import('electron')
  const options: Electron.OpenDialogOptions = {
    title: 'Choose a folder',
    message: why ?? 'Agents can read and change files in this folder. Nothing is uploaded.',
    buttonLabel: 'Use this folder',
    defaultPath: localComputerHome(),
    properties: ['openDirectory', 'createDirectory']
  }
  const parent = getMainWindow()
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
  const path = result.canceled ? undefined : result.filePaths[0]
  if (path) rememberChosenFolder(path)
  return path ? { path } : null
}
const handlers: { [M in Method]: (input: Input<M>) => Promise<Results[M]> | Results[M] } = {
  handshake: () => ({
    bridgeVersion: BRIDGE_VERSION,
    appVersion: app.getVersion(),
    platform: process.platform,
    capabilities: capabilities.filter(
      (capability) =>
        supportsCapability(process.platform, capability) &&
        (capability !== 'diagnostics' || Boolean(process.env.SENTRY_DSN)) &&
        (capability !== 'localThreads' || privateThreadsService.isSupported()) &&
        (capability !== 'chromeLocal' || Boolean(chromeLocal)) &&
        (capability !== 'localMcp' || privateThreadsService.supportsLocalMcp()) &&
        (capability !== 'localThreadPages' || privateThreadsService.supportsPages()) &&
        (capability !== 'modelRelay' || privateThreadsService.isSupported()) &&
        (capability !== 'threadQuestions' || privateThreadsService.supportsQuestions()) &&
        (capability !== 'threadUndo' || privateThreadsService.supportsUndo()) &&
        (capability !== 'threadComposer' || privateThreadsService.supportsComposer()) &&
        (capability !== 'threadMoves' || privateThreadsService.supportsMoves()) &&
        // Continuing one needs a thread that can start from earlier words.
        (capability !== 'localChats' || privateThreadsService.supportsMoves()) &&
        (capability !== 'threadTurnActions' || privateThreadsService.supportsTurnActions())
    )
  }),
  'window.openDataFolder': async () => {
    const result = await (await import('electron')).shell.openPath(app.getPath('userData'))
    if (result) throw new Error('Could not open the data folder.')
  },
  'window.openExternal': ({ url }) => openExternally(url),
  'localFiles.open': async ({ path }) => openLocalFile(path, (await import('electron')).shell),
  'window.setBadgeCount': ({ count }) => {
    setUnreadBadge(count)
  },
  'auth.signIn': ({ force }) => startWebShellSignIn(force),
  'auth.signedOut': () => clearNativeSession(),
  'attention.show': async () => {
    await authenticated()
    attentionPanel.show()
  },
  'attention.hide': () => attentionPanel.hide(),
  'attention.fit': ({ height }) => attentionPanel.fit(height),
  'attention.setCount': ({ count }) => attentionPanel.setCount(count),
  'attention.open': async ({ route }) => {
    await authenticated()
    const main = getMainWindow()
    if (main?.isMinimized()) main.restore()
    main?.show()
    main?.focus()
    emitDesktopEvent('notifications.click', route)
  },
  'capture.screenshot': async ({ display }) => {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1920, height: 1080 }
    })
    const source = sources.find(
      (item) => item.display_id === (display ?? String(screen.getPrimaryDisplay().id))
    )
    if (!source || source.thumbnail.isEmpty())
      throw new Error('Allow screen recording in System Settings to capture a screenshot.')
    return { dataUrl: source.thumbnail.toDataURL(), name: 'Screenshot.png' }
  },
  'notifications.show': ({ title, body, route }) => {
    if (!Notification.isSupported())
      throw new Error('Notifications are unavailable on this system.')
    const notification = new Notification({ title, body })
    if (deliveredNotifications.size >= 50) {
      const oldest = deliveredNotifications.values().next().value!
      deliveredNotifications.delete(oldest)
      oldest.close()
    }
    deliveredNotifications.add(notification)
    notification.once('close', () => deliveredNotifications.delete(notification))
    notification.on('click', () => {
      deliveredNotifications.delete(notification)
      const main = getMainWindow()
      if (main?.isMinimized()) main.restore()
      main?.show()
      main?.focus()
      emitDesktopEvent('notifications.click', route)
    })
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        deliveredNotifications.delete(notification)
        notification.close()
        reject(
          new Error(
            'Could not show the notification. Check notification permissions in your system settings.'
          )
        )
      }, 5000)
      notification.once('show', () => {
        clearTimeout(timer)
        resolve()
      })
      notification.once('failed', () => {
        clearTimeout(timer)
        deliveredNotifications.delete(notification)
        reject(new Error('Allow Overlay notifications in your system settings to receive alerts.'))
      })
      notification.show()
    })
  },
  'agentHost.status': () => embeddedHostService.getStatus(),
  'agentHost.start': async ({ enrollmentCode }) => {
    await authenticated()
    // The host needs somewhere to run before any folder is chosen.
    ensureLocalComputerWorkFolder()
    localComputerStoppedByUser = false
    return embeddedHostService.start({ code: enrollmentCode, name: localComputerName() })
  },
  'localComputer.status': () => localComputerStatus(),
  'localComputer.requestPermission': async ({ permission }) => {
    await authenticated()
    await requestLocalComputerPermission(localComputerSystem(), permission)
    return localComputerStatus()
  },
  'localComputer.chooseFolder': async () => { await authenticated(); return chooseFolder() },
  'localComputer.setKeepAvailable': async ({ enabled }) => {
    await authenticated()
    localComputerPreference().keepAvailable = enabled
    if (enabled) {
      localComputerStoppedByUser = false
      await embeddedHostService.resumeLocalTools()
    }
    return localComputerStatus()
  },
  'localThreads.list': async (input) => { await authenticated(); return privateThreadsService.list(input) },
  'localThreads.get': async (input) => { await authenticated(); return privateThreadsService.get(input) },
  'localThreads.activity': async (input) => { await authenticated(); return privateThreadsService.activity(input) },
  'localThreads.edits': async (input) => { await authenticated(); return privateThreadsService.edits(input) },
  'localThreads.pieces': async (input) => { await authenticated(); return privateThreadsService.pieces(input) },
  'localThreads.part': async (input) => { await authenticated(); return privateThreadsService.part(input) },
  'localThreads.search': async (input) => { await authenticated(); return privateThreadsService.search(input) },
  'localThreads.checkpoint': async (input) => { await authenticated(); return privateThreadsService.checkpoint(input) },
  'localThreads.undo': async (input) => { await authenticated(); return privateThreadsService.undo(input) },
  'localThreads.create': async (input) => { await authenticated(); return privateThreadsService.create(input) },
  'localThreads.send': async (input) => { await authenticated(); return privateThreadsService.send(input) },
  'localThreads.stop': (input) => privateThreadsService.stop(input),
  'localThreads.update': async (input) => { await authenticated(); return privateThreadsService.update(input) },
  'localThreads.delete': async (input) => { await authenticated(); return privateThreadsService.delete(input) },
  'localThreads.deleteTurn': async (input) => { await authenticated(); return privateThreadsService.deleteTurn(input) },
  'localThreads.branch': async (input) => { await authenticated(); return privateThreadsService.branch(input) },
  'localThreads.keys': async () => { await authenticated(); return privateThreadsService.keys() },
  'localThreads.setKey': async (input) => { await authenticated(); return privateThreadsService.setKey(input) },
  'localThreads.models': async (input) => { await authenticated(); return privateThreadsService.models(input) },
  'localSetup.scan': async (input) => { await authenticated(); return localSetupService.scan(input) },
  'localSetup.import': async (input) => { await authenticated(); return localSetupService.import(input) },
  'localSetup.useShellKey': async (input) => { await authenticated(); return localSetupService.useShellKey(input) },
  'localChats.scan': async (input) => { await authenticated(); return localChatsService.scan(input) },
  'localChats.import': async (input) => { await authenticated(); return localChatsService.import(input) },
  'localChats.list': async (input) => { await authenticated(); return localChatsService.list(input) },
  'localChats.get': async (input) => { await authenticated(); return localChatsService.get(input) },
  'localChats.keep': async (input) => { await authenticated(); return localChatsService.keep(input) },
  'localChats.search': async (input) => { await authenticated(); return localChatsService.search(input) },
  'localChats.remove': async (input) => {
    await authenticated()
    await localChatsService.remove(input, () => privateThreadsService.continuedFrom(input.owner))
  },
  'localChats.useFolder': async (input) => {
    await authenticated()
    const folder = await localChatsService.folder(input)
    if (folder && folderAllowed(folder)) return { path: folder }
    const { dialog } = await import('electron')
    const parent = getMainWindow()
    if (folder) {
      const options: Electron.MessageBoxOptions = {
        type: 'question', message: `Let Overlay work in “${folder}”?`,
        detail: 'This chat was about that folder. Agents can read and change files in it. Nothing is uploaded.',
        buttons: ['Allow', 'Choose another folder', 'Cancel'], defaultId: 0, cancelId: 2
      }
      const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
      if (response === 2) return null
      if (response === 0) { rememberChosenFolder(folder); return { path: folder } }
    }
    return chooseFolder(folder ? undefined : 'The folder this chat was about is no longer on this computer. Choose another one.')
  },
  'localMcp.list': async () => { await authenticated(); return privateThreadsService.mcpList() },
  'localMcp.add': async (input) => {
    await authenticated()
    await privateThreadsService.mcpSave({ ...input, importedFrom: null })
    return privateThreadsService.mcpList()
  },
  'localMcp.remove': async (input) => { await authenticated(); return privateThreadsService.mcpRemove(input) },
  'localMcp.check': async (input) => { await authenticated(); return privateThreadsService.mcpCheck(input) },
  'agentHost.stop': () => {
    // Stopping from Settings holds until the person starts it again; the watch would otherwise restart it.
    localComputerStoppedByUser = true
    return embeddedHostService.stop()
  },
  'agentHost.logs': () => embeddedHostService.getStatus().logTail,
  'diagnostics.status': () => ({ enabled: settingsService.analyticsConsentEnabled }),
  'diagnostics.configure': ({ enabled }) => {
    if (enabled && !process.env.SENTRY_DSN)
      throw new Error('Crash reporting is unavailable in this build.')
    configureDiagnostics(enabled)
  },
  'updates.status': () => update,
  'updates.check': async () => {
    if (app.isPackaged) await autoUpdater.checkForUpdates()
    return update
  },
  'updates.install': () => {
    if (update.state !== 'downloaded') throw new Error('No downloaded update is ready.')
    // Otherwise Windows opens the setup wizard and waits for clicks. Silent, it installs and opens the app again.
    autoUpdater.quitAndInstall(process.platform === 'win32', true)
  }
}
export function registerDesktopRuntime(): void {
  const runtime = resolveEmbeddedHostRuntime({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appPath: app.getAppPath() })
  if (process.platform === 'darwin' && runtime && privateThreadsService.supportsLocalMcp() && (app.isPackaged || process.env.OVERLAY_CHROME_LOCAL_DEV === '1')) {
    const origin = getWebShellOrigin()
    startChromeLocal({
      node: runtime.nodePath, home: app.getPath('home'), origin,
      info: async () => handlers.handshake(undefined),
      dispatch: async (method, input) => handlers[method](input as never),
      fetch: (url, init) => session.fromPartition(WEB_SHELL_PARTITION).fetch(url, init)
    })
    app.once('will-quit', () => chromeLocal?.close())
  }
  // No legacy native credentials are retained alongside the window's cookie session.
  safeStorageService.clearAuthSession()
  ipcMain.handle(BRIDGE_CHANNEL, async (event, method: unknown, value: unknown) => {
    if (
      !remoteWindows.has(event.sender) ||
      !isTrustedFrame(
        event.senderFrame?.url ?? '',
        event.senderFrame === event.sender.mainFrame,
        getWebShellOrigin()
      )
    )
      throw new Error('Untrusted desktop caller.')
    if (typeof method !== 'string' || !Object.hasOwn(methodSchemas, method))
      throw new Error('Unknown desktop method.')
    if (!supportsMethod(process.platform, method as Method)) throw new Error('Unsupported desktop capability.')
    if (activeCalls >= 8) throw new Error('Too many desktop operations.')
    const parsed = methodSchemas[method as Method].safeParse(value)
    if (!parsed.success) throw new Error('Invalid desktop arguments.')
    activeCalls++
    try {
      if (method === 'handshake')
        return {
          ...(await handlers.handshake(undefined)),
          surface: panelWindows.has(event.sender) ? 'panel' : 'main',
          fullScreen: BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false
        }
      // The method and its argument are checked together before dispatch.
      const handler = handlers[method as Method] as (input: unknown) => unknown
      return await handler(parsed.data)
    } finally {
      activeCalls--
    }
  })
  // Native file pages (offline, migration) need no web permissions.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  // A Mac update closes every window before `before-quit`, and waits for good if one refuses.
  systemUpdater.on('before-quit-for-update', () => attentionPanel.quitting())
  app.on('before-quit', () => {
    attentionPanel.quitting()
    clearNotifications()
    embeddedHostService.stopImmediately()
    privateThreadsService.stopAll()
  })
}
