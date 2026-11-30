/**
 * Builds the ZIP for the Chrome Web Store: the production build without the manifest `key`, which only unpacked
 * builds need (the Store adds its own). It never touches `dist/`, so a copy loaded in Chrome is not replaced.
 *
 *   bun run package        writes overlay-chrome-<version>.zip to apps/chrome/release
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const build = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-chrome-'))
const env = { ...process.env }
delete env.VITE_OVERLAY_APP_ORIGIN
try {
  execFileSync('bunx', ['vite', 'build', '--outDir', build, '--emptyOutDir'], { cwd: root, env, stdio: 'inherit' })
  // A local `.env` could point the build at another server.
  const scripts = fs.readdirSync(build, { recursive: true }).filter((file) => String(file).endsWith('.js'))
    .map((file) => fs.readFileSync(path.join(build, String(file)), 'utf8')).join('\n')
  if (!scripts.includes('https://overlay.works') || /preview\.overlay\.works|localhost:\d/.test(scripts)) {
    throw new Error('The Store build must use https://overlay.works only. Check VITE_OVERLAY_APP_ORIGIN and any .env file.')
  }
  const manifestPath = path.join(build, 'manifest.json')
  const { key: _key, ...manifest } = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  const zip = path.join(root, 'release', `overlay-chrome-${manifest.version}.zip`)
  fs.mkdirSync(path.dirname(zip), { recursive: true })
  fs.rmSync(zip, { force: true })
  execFileSync('zip', ['-q', '-r', '-X', zip, '.', '-x', '*.DS_Store'], { cwd: build })
  console.log(zip)
} finally {
  fs.rmSync(build, { recursive: true, force: true })
}
