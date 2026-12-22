// Takes the README screenshots from the built app mockup (production UI, sample data), in light and dark.
//   node internal/plans/mockups/overlay-app/build.mjs
//   node internal/plans/mockups/overlay-app/readme-shots.mjs
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import sharp from 'sharp'

const here = path.dirname(fileURLToPath(import.meta.url))
const page = pathToFileURL(path.join(here, '../built/overlay-app.html')).href
const out = path.join(here, '../../../../docs/assets/readme')

const WIDE = { width: 1280, height: 800 }
const CARD = { width: 1120, height: 700 }
const PANEL = { width: 420, height: 760 }

// Leave out screens that name a model: those names go out of date.
const SHOTS = [
  { name: 'hero', size: WIDE, route: 'agents?agent=agent_overlay&id=k17convlaunch0000000000000000000' },
  { name: 'agent-asks', size: CARD, route: 'agents?agent=agent_atlas&id=k17convatlastable000000000000000', expand: true },
  { name: 'agent-report', size: CARD, route: 'agents?agent=agent_overlay&id=k17convpricing000000000000000000' },
  { name: 'agent-draft', size: CARD, route: 'agents?agent=agent_quill&id=k17convquillpost0000000000000000' },
  { name: 'channel', size: CARD, route: 'chat?id=k17convchannellaunch000000000000' },
  { name: 'board', size: WIDE, route: 'work?view=board' },
  { name: 'timeline', size: WIDE, route: 'work?view=timeline' },
  { name: 'organization', size: CARD, route: 'work/organization' },
  { name: 'connectors', size: CARD, route: 'tools' },
  { name: 'agent-tools', size: CARD, route: 'agents/new', scrollTo: 'Grant this agent the same tools' },
  { name: 'panel-agent', size: PANEL, route: 'agents?agent=agent_overlay&id=k17convlaunch0000000000000000000' },
  { name: 'panel-channel', size: PANEL, route: 'chat?id=k17convchannellaunch000000000000' },
  { name: 'panel-work', size: PANEL, route: 'work?view=list' },
]

await mkdir(out, { recursive: true })
const browser = await chromium.launch()
try {
  await Promise.all(['light', 'dark'].map(async (theme) => {
    for (const { name, size, route, expand, scrollTo } of SHOTS) {
      const tab = await browser.newPage({ viewport: size, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'reduce' })
      await tab.goto(`${page}${theme === 'dark' ? '?theme=dark' : ''}#/w/northwind/workspace/${route}`)
      await tab.waitForTimeout(4000)
      // The folded "N waiting" count sits over the text on small sizes. The open card stays.
      const count = tab.getByRole('button', { name: /waiting/ })
      if (await count.count()) await count.first().evaluate((element) => { element.style.visibility = 'hidden' })
      if (expand) {
        await tab.getByText(/^Worked, called/).first().click()
        await tab.waitForTimeout(800)
      }
      if (scrollTo) {
        await tab.getByText(scrollTo).first().evaluate((element) => element.scrollIntoView({ block: 'start' }))
        await tab.waitForTimeout(500)
      }
      const file = path.join(out, `${name}-${theme}.webp`)
      await sharp(await tab.screenshot()).webp({ quality: 88 }).toFile(file)
      console.log(path.relative(process.cwd(), file))
      await tab.close()
    }
  }))
} finally {
  await browser.close()
}
