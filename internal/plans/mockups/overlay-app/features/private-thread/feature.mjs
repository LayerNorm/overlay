// Private threads (internal/develop/private-threads.md): the production thread, its agent panel and the approval card,
// with sample data and a stand-in for the desktop app, for visual QA.
//   MOCKUP_FEATURE=private-thread node internal/plans/mockups/overlay-app/build.mjs
import { fileURLToPath } from 'node:url'

const fixtures = JSON.stringify(fileURLToPath(new URL('./fixtures.ts', import.meta.url)))

const feature = {
  out: 'private-thread.html',
  title: 'Overlay | Private thread mockup',
  patches: [
    {
      file: 'internal/plans/mockups/overlay-app/entry.tsx',
      imports: `import { installPrivateThreadFixtures } from ${fixtures}\n`,
      replace: [['installFixtures()\n', 'installFixtures()\ninstallPrivateThreadFixtures()\n']],
    },
  ],
}

export default feature
