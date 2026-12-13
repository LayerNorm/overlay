'use client'

import { useEffect } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { CONNECT_LOCK, keepChromeBrowserConnected } from './chrome-browser-connection'
import { chromeBrowser, tellChromePanelLocation } from './chrome-extension'
import { useChromeExtensionFrame } from './useChromeExtensionFrame'

const CHECK_MS = 2_000
const RETRY_MS = 60_000

/**
 * In the Chrome side panel: keeps this browser connected to the workspace on screen, and tells the panel which page it
 * shows. Only a visible panel connects, and only one at a time, since connecting replaces the last one.
 */
export function ChromeBrowserLink() {
  const inSidePanel = useChromeExtensionFrame()
  const { isAuthenticated } = useAuth()
  const { activeWorkspaceId } = useWorkspace()
  const workspaceId = isAuthenticated ? activeWorkspaceId : null

  useEffect(() => {
    if (!inSidePanel) return
    let told = ''
    let busy = false
    let retryAt = 0
    let failures = 0
    const check = () => {
      const path = `${window.location.pathname}${window.location.search}`
      if (path !== told) tellChromePanelLocation(told = path)
      if (!workspaceId || busy || Date.now() < retryAt || document.visibilityState !== 'visible') return
      busy = true
      const connect = () => keepChromeBrowserConnected({ api: overlayAppClient.agentEnvironments, bridge: chromeBrowser, workspaceId }, document.hasFocus())
      void navigator.locks.request(CONNECT_LOCK, { ifAvailable: true }, (lock) => lock ? connect() : undefined)
        .then(() => { failures = 0 }, () => { retryAt = Date.now() + RETRY_MS * 2 ** Math.min(failures++, 4) })
        .finally(() => { busy = false })
    }
    // With several panels open, the one used last is where the person is asking from.
    const used = () => tellChromePanelLocation(told)
    check()
    const timer = window.setInterval(check, CHECK_MS)
    window.addEventListener('focus', used)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', used)
    }
  }, [inSidePanel, workspaceId])
  return null
}
