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
// Set here, so neither the environment nor a local `.env` can point the Store build at another server.
const env = { ...process.env, VITE_OVERLAY_APP_ORIGIN: 'https://overlay.works' }
try {
  execFileSync('bunx', ['vite', 'build', '--outDir', build, '--emptyOutDir'], { cwd: root, env, stdio: 'inherit' })
  const hosts = new Set(fs.readdirSync(build, { recursive: true }).filter((file) => String(file).endsWith('.js'))
    .flatMap((file) => fs.readFileSync(path.join(build, String(file)), 'utf8').match(/https?:\/\/[a-z0-9.-]+/gi) ?? [])
    .map((url) => new URL(url).hostname))
  const others = [...hosts].filter((host) => host !== 'overlay.works' && /(^|\.)overlay\.works|^localhost$|^127\./.test(host))
  if (!hosts.has('overlay.works') || others.length) {
    throw new Error(`The Store build must use overlay.works only. Found: ${[...hosts].join(', ')}`)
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
