import { CHROME_EXTENSION_ORIGIN } from '@overlay/chrome-bridge'
import type { DesktopBridge, Handshake } from '@overlay/desktop-bridge'
import { isChromeExtensionFrame } from '@/components/chrome/chrome-extension'

export type ChromeThreads = { bridge: DesktopBridge; info: Handshake; workspaceId: string; userId: string }

// A narrow channel for private threads. It must never make the panel a desktop window.
export function watchChromeThreads(userId: string, changed: (connection: ChromeThreads | null) => void) {
  if (!isChromeExtensionFrame()) return
  const post = (overlayLocal: unknown) => window.parent.postMessage({ overlayLocal }, CHROME_EXTENSION_ORIGIN)
  const pending = new Map<string, { resolve: (value: never) => void; reject: (reason: Error) => void }>()
  const listeners = new Map<string, Set<(value: never) => void>>()
  let current: ChromeThreads | null = null
  const reset = () => {
    current = null
    for (const call of pending.values()) call.reject(new Error('Overlay Desktop disconnected.'))
    pending.clear()
    listeners.clear()
    changed(null)
  }
  function receive(event: MessageEvent) {
    if (event.source !== window.parent || event.origin !== CHROME_EXTENSION_ORIGIN) return
    const message = event.data?.overlayLocal
    if (!message) return
    if (message.offline) return reset()
    if (message.info) {
      if (message.userId !== userId || message.info.bridgeVersion !== 1) return reset()
      if (current?.workspaceId === message.workspaceId) return
      reset()
      const bridge: DesktopBridge = {
        handshake: async () => message.info,
        call(method, input) {
          if (current?.bridge !== bridge) return Promise.reject(new Error('Open Overlay Desktop.'))
          const id = crypto.randomUUID()
          return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
              pending.delete(id)
              reject(new Error('Overlay Desktop did not answer.'))
            }, 120000)
            pending.set(id, {
              resolve: (value) => {
                clearTimeout(timeout)
                resolve(value)
              },
              reject: (error) => {
                clearTimeout(timeout)
                reject(error)
              },
            })
            post({ id, method, input })
          })
        },
        on(event, callback) {
          const group = listeners.get(event) ?? new Set()
          listeners.set(event, group)
          group.add(callback)
          return () => {
            group.delete(callback)
          }
        },
      }
      current = { bridge, info: message.info, workspaceId: message.workspaceId, userId }
      changed(current)
    } else if (message.event) {
      listeners.get(message.event)?.forEach((callback) => callback(message.value as never))
    } else {
      const call = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) call?.reject(new Error(message.error))
      else call?.resolve(message.result as never)
    }
  }
  window.addEventListener('message', receive)
  post({ probe: true })
  return () => {
    window.removeEventListener('message', receive)
    reset()
  }
}
