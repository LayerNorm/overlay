import { createHash } from 'node:crypto'
import type { Element, Root } from 'hast'
import { fromHtml } from 'hast-util-from-html'

/**
 * Finds the inline scripts in a prerendered page that the nonce CSP would block. A static shell is built once, so its
 * inline scripts never carry a request nonce; only the ones whose hash is in `INLINE_SCRIPT_HASHES` (`src/proxy.ts`) can
 * run. React adds others when a finished Suspense boundary in the shell is too large to inline (its `$RC` reveal
 * script, which then never defines `$RC` for the streamed part), and a fully static page ships all of Next's scripts
 * inline. Either way the page can't hydrate.
 */

export type BlockedInlineScript = { hash: string; preview: string }

const EXECUTABLE_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module'])

function inlineScripts(node: Root | Element, found: string[] = []): string[] {
  for (const child of node.children) {
    if (child.type !== 'element') continue
    if (child.tagName === 'script') {
      const { src, type } = child.properties
      const typeValue = (typeof type === 'string' ? type : '').trim().toLowerCase()
      if (src === undefined && EXECUTABLE_TYPES.has(typeValue)) {
        found.push(child.children.map((text) => (text.type === 'text' ? text.value : '')).join(''))
      }
    } else {
      inlineScripts(child, found)
    }
  }
  return found
}

export function sha256Source(text: string): string {
  return `'sha256-${createHash('sha256').update(text).digest('base64')}'`
}

export function findBlockedInlineScripts(html: string, allowedHashes: readonly string[]): BlockedInlineScript[] {
  const allowed = new Set(allowedHashes)
  const blocked: BlockedInlineScript[] = []
  for (const body of inlineScripts(fromHtml(html))) {
    const hash = sha256Source(body)
    if (!allowed.has(hash)) blocked.push({ hash, preview: body.slice(0, 80) })
  }
  return blocked
}

/** `auth/sign-in.html` → `/auth/sign-in`, `index.html` → `/`. Paths are relative to the build's `server/app` folder. */
export function prerenderedHtmlPathname(relativePath: string): string {
  const withoutExtension = relativePath.replace(/\\/g, '/').replace(/\.html$/, '')
  if (withoutExtension === 'index') return '/'
  return `/${withoutExtension.replace(/\/index$/, '')}`
}
