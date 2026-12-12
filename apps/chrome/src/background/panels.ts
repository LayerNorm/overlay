const PORT = 'overlay-panel'
const open = new Map<chrome.runtime.Port, number>()

/** The side panel's end. It reconnects whenever Chrome has stopped the service worker. */
export async function reportPanel(): Promise<void> {
  const { id } = await chrome.windows.getCurrent()
  if (id === undefined) return
  const port = chrome.runtime.connect({ name: PORT })
  port.postMessage({ windowId: id })
  port.onDisconnect.addListener(() => { setTimeout(() => { void reportPanel() }, 300) })
}

/**
 * The service worker's end. Each panel says which window it is in, because Chrome does not: `getContexts` gives -1 for a
 * side panel.
 */
export function watchPanels(): void {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== PORT || port.sender?.id !== chrome.runtime.id
      || !port.sender.url?.startsWith(chrome.runtime.getURL('sidepanel.html'))) return
    port.onMessage.addListener((message: { windowId?: unknown }) => {
      if (typeof message?.windowId === 'number') open.set(port, message.windowId)
    })
    port.onDisconnect.addListener(() => { open.delete(port) })
  })
}

/** The windows where the side panel is open now. */
export async function panelWindows(): Promise<number[]> {
  for (let tries = 0; open.size === 0 && tries < 10; tries++) {
    // A worker Chrome just restarted hears from an open panel a moment later.
    if (!(await chrome.runtime.getContexts({ documentUrls: [chrome.runtime.getURL('sidepanel.html')] })).length) return []
    await new Promise((resolve) => { setTimeout(resolve, 200) })
  }
  return [...new Set(open.values())]
}
