/**
 * After `next build`: every prerendered page on a nonce path (`isNoncePolicyPath`) may only inline scripts whose hash
 * is in `INLINE_SCRIPT_HASHES`. A dev server or a preview with nonces off can't show a violation; this check can,
 * whatever `SECURITY_CSP_NONCE` was during the build, because prerendering never stamps a nonce.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { INLINE_SCRIPT_HASHES, isNoncePolicyPath } from '@/proxy'
import { findBlockedInlineScripts, prerenderedHtmlPathname } from '@/server/security/static-shell-scripts'

const distDir = process.env.NEXT_DIST_DIR?.trim() || '.next'
const appDir = join(distDir, 'server', 'app')

function htmlFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) return htmlFiles(path)
    return entry.endsWith('.html') ? [path] : []
  })
}

let files: string[]
try {
  files = htmlFiles(appDir)
} catch {
  console.error(`No build output at ${appDir}. Run \`bun run build\` first.`)
  process.exit(1)
}

let checked = 0
let failures = 0
for (const file of files) {
  const pathname = prerenderedHtmlPathname(relative(appDir, file))
  if (!isNoncePolicyPath(pathname)) continue
  checked++
  const blocked = findBlockedInlineScripts(readFileSync(file, 'utf8'), INLINE_SCRIPT_HASHES)
  if (blocked.length === 0) continue
  failures++
  console.error(`${pathname}: ${blocked.length} inline script(s) the nonce CSP would block`)
  for (const script of blocked) console.error(`  ${script.hash} ${JSON.stringify(script.preview)}`)
}

if (checked === 0) {
  console.error(`No prerendered nonce-path pages found under ${appDir}; the check would prove nothing.`)
  process.exit(1)
}
if (failures > 0) {
  console.error(
    '\nThese pages are served from their static shell with a nonce policy, so the scripts above never run and the page\n'
    + 'cannot hydrate. See "Inline scripts in the prerendered shell" in internal/develop/cache-components-design-decisions.md.',
  )
  process.exit(1)
}
console.log(`Static shell scripts: ${checked} prerendered nonce-path page(s) only inline allowed scripts.`)
