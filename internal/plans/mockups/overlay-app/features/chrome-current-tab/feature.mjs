// Proposed: the tab beside the Chrome side panel, shown as a chip in the message box. The production web app with only
// that chip added; `chrome-current-tab.html` frames it beside sample pages and compares the three ways to share a tab.
//   MOCKUP_FEATURE=chrome-current-tab node internal/plans/mockups/overlay-app/build.mjs
import { fileURLToPath } from 'node:url'

const components = JSON.stringify(fileURLToPath(new URL('./components.tsx', import.meta.url)))
const fixtures = JSON.stringify(fileURLToPath(new URL('./fixtures.ts', import.meta.url)))

export default {
  out: 'chrome-current-tab-app.html',
  title: 'Overlay | Current tab mockup',
  patches: [
    {
      file: 'internal/plans/mockups/overlay-app/entry.tsx',
      imports: `import { installCurrentTabFixtures } from ${fixtures}\n`,
      replace: [['installFixtures()\n', 'installFixtures()\ninstallCurrentTabFixtures()\n']],
    },
    {
      file: 'src/features/chat/components/ChatComposer.tsx',
      imports: `import { CurrentTabChip } from ${components}\n`,
      replace: [['<AttachmentPreviewTray {...props} />', '<CurrentTabChip />\n        <AttachmentPreviewTray {...props} />']],
    },
  ],
}
