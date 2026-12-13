import { envelope, parseAppLocation, parseAppRequest } from '@overlay/chrome-bridge'
import { APP_ORIGIN } from '../config'
import { panelTabId, reportPanel } from '../background/panels'
import { readSession } from '../background/store'
import { hasConsent, readAnswer } from '../consent'
import { mountControlBar } from '../control-bar'
import { answerAppRequest, readPageInTab, type BridgeHost } from './bridge'
import { requestConsent } from './consent-screen'

// Opened for one tab, which its address names. Beside a tab an agent opened, it starts in that agent's conversation.
const tabId = panelTabId()
const panel = tabId === null ? null : reportPanel(tabId)
const chat = tabId === null ? undefined : (await readSession()).chats[tabId]

// The side panel is the web app, framed full-bleed. Sign-in, chats, agents, files and settings are the app's own.
const frame = document.createElement('iframe')
frame.src = `${APP_ORIGIN}${chat ?? '/app'}`
frame.title = 'Overlay'
frame.allow = 'clipboard-read; clipboard-write; microphone'
mountControlBar(document.body)

const host: BridgeHost = {
  hasConsent,
  requestConsent: () => requestConsent(frame),
  async activeTab() {
    return tabId === null ? undefined : await chrome.tabs.get(tabId).catch(() => undefined)
  },
  async readTab(tabId) {
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: readPageInTab })
    return result?.result
  },
  openTab: (url) => chrome.tabs.create({ url }),
  browser: (message) => chrome.runtime.sendMessage(message),
}

window.addEventListener('message', (event) => {
  if (event.origin !== APP_ORIGIN || event.source !== frame.contentWindow) return
  const path = parseAppLocation(event.data)
  if (path) panel?.at(path)
  const request = parseAppRequest(event.data)
  if (!request) return
  void answerAppRequest(request, host).then((reply) => {
    frame.contentWindow?.postMessage(envelope(reply), APP_ORIGIN)
  })
})

// Asked once, before the app opens. Either answer opens it; "Not now" only keeps Overlay from reading tabs.
void readAnswer()
  .then((answer) => answer ?? requestConsent(null))
  .then(() => document.body.append(frame))

// Only the exact app frame can reach the worker's local thread channel.
let desktopPort: chrome.runtime.Port
function connectDesktop() {
  desktopPort = chrome.runtime.connect({ name: 'local-threads' })
  desktopPort.onMessage.addListener(local => frame.contentWindow?.postMessage({ overlayLocal: local }, APP_ORIGIN))
  desktopPort.onDisconnect.addListener(() => {
    frame.contentWindow?.postMessage({ overlayLocal: { offline: true } }, APP_ORIGIN)
    setTimeout(connectDesktop, 500)
  })
}
connectDesktop()
window.addEventListener('message', event => {
  if (event.origin === APP_ORIGIN && event.source === frame.contentWindow && event.data?.overlayLocal) {
    desktopPort.postMessage(event.data.overlayLocal)
  }
})
