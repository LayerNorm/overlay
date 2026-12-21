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
import { Button } from '@overlay/ui/primitives'
import { DESKTOP_HOME_PATH } from '@/shared/auth/desktop-home'
import { loadDesktopBridgeContract } from './desktop-bridge-loader'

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
    void contract
      .then(async ({ getDesktopBridge }) => {
        const bridge = getDesktopBridge()
        if (!bridge || disposed) return
        const info = await bridge.handshake()
        if (disposed || info.bridgeVersion !== 1) return
        setDesktop({ bridge, info })
        document.documentElement.dataset.desktop =
          info.platform === 'darwin' ? 'mac' : info.platform
      })
      .catch(() => {
        /* An incompatible desktop behaves like a browser. */
      })
    return () => {
      disposed = true
      delete document.documentElement.dataset.desktop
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
      {updateReady && desktop ? (
        <div
          role="status"
          className="fixed right-4 top-4 z-50 flex items-center gap-3 rounded-lg border bg-popover p-3 text-sm shadow-sm"
        >
          An Overlay update is ready.
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void desktop.bridge.call('updates.install', undefined)
            }
          >
            Restart to update
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setUpdateReady(false)}
          >
            Later
          </Button>
        </div>
      ) : null}
      <ChromeContext.Provider value={chrome?.userId === user?.id ? chrome : null}>{children}</ChromeContext.Provider>
    </DesktopContext.Provider>
  )
}
