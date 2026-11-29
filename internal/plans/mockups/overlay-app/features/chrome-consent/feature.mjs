// Proposed: the Chrome extension asks before it reads anything from a tab. The production web app with that screen on
// top; `chrome-consent.html` frames it beside a sample page and plays the extension.
//   MOCKUP_FEATURE=chrome-consent node internal/plans/mockups/overlay-app/build.mjs
import { fileURLToPath } from 'node:url'

const components = JSON.stringify(fileURLToPath(new URL('./components.tsx', import.meta.url)))
const shell = '<div data-app-shell className="flex h-screen overflow-hidden bg-background text-foreground">'

export default {
  out: 'chrome-consent-app.html',
  title: 'Overlay | Chrome consent mockup',
  patches: [
    {
      file: 'internal/plans/mockups/overlay-app/entry.tsx',
      imports: `import { ConsentScreen } from ${components}\n`,
      replace: [[shell, `${shell}<ConsentScreen />`]],
    },
    {
      file: 'src/components/chrome/useChromeExtensionFrame.ts',
      replace: [['useSyncExternalStore(subscribe, isChromeExtensionFrame, () => false)', 'true']],
    },
    {
      // The production chip, asking the mockup page for the tab instead of the extension.
      file: 'src/components/chrome/chrome-extension.ts',
      replace: [
        ['const REPLY_TIMEOUT_MS = 8_000', `const REPLY_TIMEOUT_MS = 8_000
let mockTab: ChromePage | null = null
window.addEventListener('message', (event) => { if (event.source === window.parent && event.data?.mockup === 'consent') mockTab = event.data.tab })`],
        ["return (await ask('page.current', { type: 'page.current' })).page", 'return mockTab'],
      ],
    },
  ],
}
