import type { BrowserStatus, ExtensionPageMessage, InPageMessage } from '../messages'
import { answer, clearControl, stopActive, watchTabs } from './control'
import { browserState, disableBrowser, enableBrowser, setConsent, startLoop } from './service'
import { watchPanels } from './panels'
import { siteOf } from './sites'
import { readLocal, readSession, updateSites } from './store'

const WAKE = 'overlay-wake'

// The toolbar button opens Overlay in the side panel.
const setUp = () => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
}
chrome.runtime.onInstalled.addListener(setUp)
chrome.runtime.onStartup.addListener(setUp)

// Chrome can stop this worker at any time; the alarm starts it again, which restarts the loop.
void chrome.alarms.create(WAKE, { periodInMinutes: 0.5 })
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === WAKE) startLoop() })

// Only the extension's own pages and worker may read what is stored here, never the code it runs inside web pages.
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
watchTabs()
watchPanels()
// A call that was running when Chrome stopped the worker is gone, so its controls must not stay on screen.
const ready = clearControl()
startLoop()

async function status(): Promise<BrowserStatus> {
  return { browser: await browserState(), sites: (await readLocal()).sites }
}

async function fromExtensionPage(message: ExtensionPageMessage): Promise<BrowserStatus> {
  if (message.type === 'consent.set') await setConsent(message.agreed === true)
  else if (message.type === 'browser.enable') await enableBrowser(message.code)
  else if (message.type === 'browser.disable') await disableBrowser()
  else if (message.type === 'browser.remove-site') {
    await updateSites(({ [message.site]: _removed, ...sites }) => sites)
  } else if (message.type === 'ask.answer') answer(message.id, message.decision)
  else if (message.type === 'control.stop') await stopActive()
  return await status()
}

/**
 * A page's own frame can be taken over, so it may only answer about its own site, and only stop what uses its tab.
 * `url` is Chrome's record of the page that was clicked: the tab may have moved since the question was drawn.
 */
async function fromPage(message: InPageMessage, tabId: number, url: string): Promise<void> {
  const { ask, active } = await readSession()
  if (message.type === 'page.control.stop') {
    if (active?.tabId === tabId) await stopActive()
  } else if (message.type === 'page.ask.answer' && ask?.inPage && ask.tabId === tabId && ask.id === message.id
    && siteOf(url) === ask.site) {
    answer(message.id, message.decision)
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionPageMessage | InPageMessage, sender, respond) => {
  if (sender.id !== chrome.runtime.id || typeof message?.type !== 'string') return
  if (sender.url?.startsWith(chrome.runtime.getURL(''))) {
    void ready.then(() => fromExtensionPage(message as ExtensionPageMessage)).then(respond)
    return true
  }
  if (sender.tab?.id !== undefined && sender.frameId === 0) void fromPage(message as InPageMessage, sender.tab.id, sender.url ?? '')
})
