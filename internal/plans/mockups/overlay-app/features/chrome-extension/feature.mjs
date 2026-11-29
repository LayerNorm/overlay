// The Chrome extension's side panel (internal/plans/CHROME_EXTENSION_PARITY_PLAN.md): the production web app at
// side-panel width, with a thread in which Atlas uses the person's own Chrome (`chrome_browser` tool rows) and
// Settings → Browser with sample sites. `chrome-extension.html` frames this output inside a Chrome window with the in-page
// consent bar, the "Atlas is using this tab" pill and the download confirmation.
//   MOCKUP_FEATURE=chrome-extension node internal/plans/mockups/overlay-app/build.mjs
import { fileURLToPath } from 'node:url'

const components = JSON.stringify(fileURLToPath(new URL('./components.tsx', import.meta.url)))
const fixtures = JSON.stringify(fileURLToPath(new URL('./fixtures.ts', import.meta.url)))

export default {
  out: 'chrome-extension-app.html',
  title: 'Overlay | Chrome side panel mockup',
  patches: [
    {
      file: 'internal/plans/mockups/overlay-app/entry.tsx',
      imports: `import { installChromeExtensionFixtures } from ${fixtures}\n`,
      replace: [['installFixtures()\n', 'installFixtures()\ninstallChromeExtensionFixtures()\n']],
    },
    {
      // The production page with sample settings: outside the side panel there is no extension to ask.
      file: 'src/app/app/settings/page.tsx',
      replace: [[
        "import { ChromeBrowserSettings } from '@/features/settings/components/ChromeBrowserSettings'",
        `import { ChromeBrowserSettings } from ${components}`,
      ]],
    },
    {
      // Settings → Browser appears only inside the extension's side panel; the mockup always shows it.
      file: 'src/components/chrome/useChromeExtensionFrame.ts',
      replace: [['useSyncExternalStore(subscribe, isChromeExtensionFrame, () => false)', 'true']],
    },
  ],
}
