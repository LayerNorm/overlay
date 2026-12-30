'use client'

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { useRouter } from 'next/navigation'
import type { DesktopBridge, Handshake } from '@overlay/desktop-bridge'
import { useAuth } from '@/contexts/AuthContext'
import { DESKTOP_HOME_PATH } from '@/shared/auth/desktop-home'
import { loadDesktopBridgeContract } from './desktop-bridge-loader'
import { DesktopUpdateCard } from './DesktopUpdateCard'

import { watchChromeThreads, type ChromeThreads } from './chrome-threads'
import { useOptionalWorkspace } from '@/contexts/WorkspaceContext'

void loadDesktopBridgeContract()?.catch(() => {})

const ChromeContext = createContext<ChromeThreads | null>(null)
export function useThreadDesktop() {
  const desktop = useDesktopBridge()
  const chrome = useContext(ChromeContext)
  const workspace = useOptionalWorkspace()
  return desktop ?? (chrome && chrome.workspaceId === workspace?.activeWorkspace?.id ? chrome : null)
}

type Desktop = { bridge: DesktopBridge; info: Handshake }
const DesktopContext = createContext<Desktop | null>(null)
export const useDesktopBridge = () => useContext(DesktopContext)

export function DesktopProvider({ children }: { children: ReactNode }) {
  const [desktop, setDesktop] = useState<Desktop | null>(null)
  const [updateReady, setUpdateReady] = useState(false)
  const { isAuthenticated, isLoading, user } = useAuth()
  const [chrome, setChrome] = useState<ChromeThreads | null>(null)
  useEffect(() => {
    if (user?.id && !desktop) return watchChromeThreads(user.id, setChrome)
  }, [user?.id, desktop])
  const router = useRouter()
  useEffect(() => {
    const contract = loadDesktopBridgeContract()
    if (!contract) return
    let disposed = false
    let offFullScreen: (() => void) | undefined
    // The Mac app draws no window buttons in full screen, so the strip kept for them goes.
    const setFullScreen = (on: boolean) => document.documentElement.toggleAttribute('data-full-screen', on)
    void contract
      .then(async ({ getDesktopBridge }) => {
        const bridge = getDesktopBridge()
        if (!bridge || disposed) return
        const info = await bridge.handshake()
        if (disposed || info.bridgeVersion !== 1) return
        setDesktop({ bridge, info })
        document.documentElement.dataset.desktop =
          info.platform === 'darwin' ? 'mac' : info.platform
        setFullScreen(info.fullScreen === true)
        offFullScreen = bridge.on('window.fullScreen', setFullScreen)
      })
      .catch(() => {
        /* An incompatible desktop behaves like a browser. */
      })
    return () => {
      disposed = true
      offFullScreen?.()
      delete document.documentElement.dataset.desktop
      setFullScreen(false)
    }
  }, [])
  useEffect(() => {
    if (
      !desktop?.info.capabilities.includes('auth') ||
      isLoading ||
      isAuthenticated
    )
      return
    void desktop.bridge.call('auth.signedOut', undefined).catch(() => {})
    // A signed-out main window shows the desktop's own home, not the guest app.
    if (desktop.info.surface !== 'panel') router.replace(DESKTOP_HOME_PATH)
  }, [desktop, isAuthenticated, isLoading, router])
  useEffect(() => {
    if (!desktop) return
    const offClick = desktop.info.capabilities.includes('notifications')
      ? desktop.bridge.on('notifications.click', (route) => {
          // Only the main window follows a link; the floating question card stays where it is.
          if (desktop.info.surface !== 'panel' && route.startsWith('/app') && !route.includes('\\'))
            router.push(route)
        })
      : () => {}
    const offUpdate = desktop.info.capabilities.includes('updates')
      ? desktop.bridge.on('updates.status', (status) =>
          setUpdateReady(status.state === 'downloaded'),
        )
      : () => {}
    return () => {
      offClick()
      offUpdate()
    }
  }, [desktop, router])
  return (
    <DesktopContext.Provider value={desktop}>
      {updateReady && desktop && desktop.info.surface !== 'panel' ? (
        <DesktopUpdateCard
          onRestart={() => desktop.bridge.call('updates.install', undefined)}
          onLater={() => setUpdateReady(false)}
        />
      ) : null}
      <ChromeContext.Provider value={chrome?.userId === user?.id ? chrome : null}>{children}</ChromeContext.Provider>
    </DesktopContext.Provider>
  )
}
