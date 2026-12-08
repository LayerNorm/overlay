import { mountControlBar } from '../control-bar'

// Shown in an agent's tab while the person decides about a site, so no web page is behind or over the question.
const idle = document.getElementById('idle')!
const tab = await chrome.tabs.getCurrent()
mountControlBar(document.getElementById('ask')!, {
  tabId: () => tab?.id,
  onChange: (asking) => { idle.hidden = asking },
})
