import { renderToStaticMarkup } from 'react-dom/server'
import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import PageError from '../../error'
import { AppRouteErrorState } from './AppRouteErrorState'

test('AppRouteErrorState renders a scoped retry affordance', () => {
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  const markup = renderToStaticMarkup(
    <AppRouteErrorState
      error={new Error('Deliberate route failure')}
      reset={() => undefined}
      title="Knowledge failed to load"
    />,
  )

  assert.equal(markup.includes('data-testid="app-route-error"'), true)
  assert.equal(markup.includes('Knowledge failed to load'), true)
  assert.match(markup, /Try again/)
  assert.match(markup, /Reload/)
  assert.doesNotMatch(markup, /Deliberate route failure/)
})

test('the full-page fallback asks to reload without exposing backend details', () => {
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  const error = Object.assign(new Error('[CONVEX Q(example)] Server Error'), { digest: 'internal-id' })
  const markup = renderToStaticMarkup(<PageError error={error} />)
  assert.match(markup, /Please reload/)
  assert.match(markup, /<button[^>]*>.*Reload<\/button>/)
  assert.doesNotMatch(markup, /CONVEX|Server Error|internal-id/)
})
