import assert from 'node:assert/strict'
import test from 'node:test'
import { INLINE_SCRIPT_HASHES } from '@/proxy'
import { THEME_INIT_SCRIPT } from '@/shared/app/theme-init-script'
import { findBlockedInlineScripts, prerenderedHtmlPathname } from './static-shell-scripts'

const SHELL_TIME_SCRIPT = 'requestAnimationFrame(function(){$RT=performance.now()});'

// What React writes into a prerendered shell when a finished Suspense boundary is too large to inline: its reveal
// runtime plus the call, in one script. The runtime is then never defined for the streamed part ("$RC is not defined").
const OUTLINED_BOUNDARY_SCRIPT = '$RB=[];$RV=function(a){};\n$RC=function(a,b){};$RC("B:1","S:1")'

function shell(...scripts: string[]): string {
  return `<!DOCTYPE html><html><head><script>${THEME_INIT_SCRIPT}</script><script src="/_next/static/chunks/main.js" async=""></script></head>`
    + `<body><div>form</div>${scripts.map((script) => `<script>${script}</script>`).join('')}</body></html>`
}

test('a shell with only the allowed inline scripts passes', () => {
  assert.deepEqual(findBlockedInlineScripts(shell(SHELL_TIME_SCRIPT), INLINE_SCRIPT_HASHES), [])
})

test("React's outlined boundary script in a shell is reported", () => {
  const blocked = findBlockedInlineScripts(shell(SHELL_TIME_SCRIPT, OUTLINED_BOUNDARY_SCRIPT), INLINE_SCRIPT_HASHES)
  assert.equal(blocked.length, 1)
  assert.match(blocked[0]!.preview, /^\$RB=\[\]/)
})

test('a fully static page ships flight data inline, which is reported', () => {
  const blocked = findBlockedInlineScripts(shell('(self.__next_f=self.__next_f||[]).push([0])'), INLINE_SCRIPT_HASHES)
  assert.equal(blocked.length, 1)
})

test('external and non-executable scripts are ignored', () => {
  const html = shell() + '<script type="application/ld+json">{"@type":"Organization"}</script><script src="/a.js"></script>'
  assert.deepEqual(findBlockedInlineScripts(html, INLINE_SCRIPT_HASHES), [])
})

test('prerendered files map to their pathnames', () => {
  assert.equal(prerenderedHtmlPathname('index.html'), '/')
  assert.equal(prerenderedHtmlPathname('auth/sign-in.html'), '/auth/sign-in')
  assert.equal(prerenderedHtmlPathname('auth.html'), '/auth')
})
