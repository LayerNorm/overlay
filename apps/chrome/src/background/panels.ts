const PORT = 'overlay-panel'

/** A side panel is opened for one tab. `path` is the page of the app it shows, and `seenAt` when it was last used. */
export type OpenPanel = { tabId: number; path: string; seenAt: number }

const open = new Map<chrome.runtime.Port, OpenPanel>()

/** The tab a panel page belongs to. Chrome never says, so the panel's own address does. */
export function panelTabId(search = location.search): number | null {
  const id = new URLSearchParams(search).get('tabId')
  return id && /^\d+$/.test(id) ? Number(id) : null
}

const address = (tabId: number) => `sidepanel.html?tabId=${tabId}`

/**
 * Opens the panel for one tab, so it hides on every other tab and is there again when the person comes back. Chrome
 * allows it only during a click, so nothing here may wait first.
 */
export function openPanel(tabId: number): void {
  void chrome.sidePanel.setOptions({ tabId, path: address(tabId), enabled: true })
  void chrome.sidePanel.open({ tabId }).catch(() => undefined)
}

/** The toolbar button: opens the panel for this tab, or closes it there. */
export function togglePanel(tabId: number): void {
  // Chrome 141 and later. Before that, the panel's own close button does it.
  const { close } = chrome.sidePanel as typeof chrome.sidePanel & { close?: (options: { tabId: number }) => Promise<void> }
  if (close && [...open.values()].some((panel) => panel.tabId === tabId)) void close({ tabId }).catch(() => undefined)
  else openPanel(tabId)
}

/** The side panel's end. It reconnects whenever Chrome has stopped the service worker. */
export function reportPanel(tabId: number): { at: (path: string) => void } {
  const panel: OpenPanel = { tabId, path: '', seenAt: Date.now() }
  let port: chrome.runtime.Port | null = null
  const send = () => { try { port?.postMessage(panel) } catch { /* The next connection sends it. */ } }
  const connect = () => {
    port = chrome.runtime.connect({ name: PORT })
    port.onDisconnect.addListener(() => { setTimeout(connect, 300) })
    send()
  }
  const seen = () => {
    if (document.visibilityState !== 'visible') return
    panel.seenAt = Date.now()
    send()
  }
  connect()
  document.addEventListener('visibilitychange', seen)
  window.addEventListener('focus', seen)
  return { at: (path) => { panel.path = path; seen(); send() } }
}

/** The service worker's end. `onChange` runs when a panel opens or closes. */
export function watchPanels(onChange: () => void): void {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== PORT || port.sender?.id !== chrome.runtime.id
      || !port.sender.url?.startsWith(chrome.runtime.getURL('sidepanel.html'))) return
    port.onMessage.addListener((message: Partial<OpenPanel>) => {
      if (typeof message?.tabId !== 'number' || typeof message.path !== 'string' || typeof message.seenAt !== 'number') return
      const opened = !open.has(port)
      open.set(port, { tabId: message.tabId, path: message.path, seenAt: message.seenAt })
      if (opened) onChange()
    })
    port.onDisconnect.addListener(() => { if (open.delete(port)) onChange() })
  })
}

/** The open panels, the one used last first. */
export async function openPanels(): Promise<OpenPanel[]> {
  for (let tries = 0; open.size === 0 && tries < 10; tries++) {
    // A worker Chrome just restarted hears from an open panel a moment later.
    if (!(await chrome.runtime.getContexts({})).some(({ documentUrl }) => documentUrl?.startsWith(chrome.runtime.getURL('sidepanel.html')))) return []
    await new Promise((resolve) => { setTimeout(resolve, 200) })
  }
  return [...open.values()].sort((left, right) => right.seenAt - left.seenAt)
}
