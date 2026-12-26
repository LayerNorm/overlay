import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { LANDING_TOKEN_ALIASES } from './landingTokenAliases'

/** Color tokens a stylesheet block defines from another token, which the browser resolves where they are declared. */
function aliasesIn(path: string, start: string): Record<string, string> {
  const css = readFileSync(path, 'utf8')
  const from = css.indexOf(start)
  assert.notEqual(from, -1, `${start} in ${path}`)
  const block = css.slice(from, css.indexOf('\n}', from))
  return Object.fromEntries([...block.matchAll(/^\s*(--[\w-]+): (var\(--[\w-]+\));/gm)]
    .filter(([, name]) => !name!.startsWith('--font-') && name !== '--color-destructive-foreground')
    .map(([, name, value]) => [name!, value!]))
}

test('the landing theme declares every aliased color again, so shared buttons follow it in dark mode', () => {
  assert.deepEqual(LANDING_TOKEN_ALIASES, {
    ...aliasesIn('packages/overlay-ui/src/styles.css', ':root {'),
    ...aliasesIn('src/app/globals.css', '@theme {'),
  })
})
