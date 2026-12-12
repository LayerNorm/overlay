import { envelope, parseAppRequest } from '@overlay/chrome-bridge'
import { APP_ORIGIN } from '../config'
import { reportPanel } from '../background/panels'
import { hasConsent, readAnswer } from '../consent'
import { mountControlBar } from '../control-bar'
import { answerAppRequest, readPageInTab, type BridgeHost } from './bridge'
import { requestConsent } from './consent-screen'

// The side panel is the web app, framed full-bleed. Sign-in, chats, agents, files and settings are the app's own.
const frame = document.createElement('iframe')
frame.src = `${APP_ORIGIN}/app`
frame.title = 'Overlay'
frame.allow = 'clipboard-read; clipboard-write; microphone'
mountControlBar(document.body)
void reportPanel()

const host: BridgeHost = {
  hasConsent,
  requestConsent: () => requestConsent(frame),
  async activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    return tab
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
