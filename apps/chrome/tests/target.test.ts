import { expect, it } from 'vitest'
import { chromeBrowserText, chromeBrowserVariants } from '../../../packages/overlay-agent-bridge-protocol/src/browser-tools'
import { chromeBrowserRequiresApproval } from '../../../packages/overlay-agent-bridge-protocol/src/computer-tools'

it('keeps observation separate from authorization and mutation', () => {
  const snapshot = chromeBrowserVariants.parse({ action: 'snapshot', target: 'February selector' })
  expect(chromeBrowserVariants.safeParse({ ...snapshot, x: 10, y: 20 }).success).toBe(false)
  expect(chromeBrowserText(snapshot, { mode: 'handoff' })).toMatch(/ask the person/)
  expect(chromeBrowserText(snapshot, { mode: 'visual', width: 200, height: 300 })).toMatch(/200 by 300/)
  expect(chromeBrowserText({ action: 'click', x: 10, y: 20 }, { uncertain: true })).toMatch(/Do not repeat/)
})

it.each(['click', 'double_click', 'drag'])('gates confirmed %s by ref and position', (action) => {
  for (const location of [{ ref: 'abc' }, { x: 3, y: 4 }]) {
    const input = chromeBrowserVariants.parse({ action, ...location, confirm: true, ...(action === 'drag' ? { toRef: 'b' } : {}) })
    expect(chromeBrowserRequiresApproval(input)).toBe(true)
  }
})
