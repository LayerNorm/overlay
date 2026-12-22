import assert from 'node:assert/strict'
import test from 'node:test'
import { createBootAppShownFlag } from './boot-loader-state'

test('the app-shown flag flips only after the app rendered once', () => {
  const appShown = createBootAppShownFlag()
  assert.equal(appShown.wasShown(), false)
  appShown.markShown()
  assert.equal(appShown.wasShown(), true)
})
