import { renderToStaticMarkup } from 'react-dom/server'
import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { AppBootLoader } from '@/components/layout/AppBootLoader'
import { AppShellLoadingFallback, InitialAppLoading, NeutralRouteSkeleton } from './AppRouteSkeletons'

test('every boot gate renders the same still screen, so one replacing another cannot be seen', () => {
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  const shell = renderToStaticMarkup(<AppShellLoadingFallback />)
  assert.equal(shell, renderToStaticMarkup(<InitialAppLoading />))
  assert.equal(shell, renderToStaticMarkup(<AppBootLoader />))
  assert.equal(shell.includes('Loading Overlay'), true)
  assert.equal(shell.includes('approved-brand--look'), true)
  assert.equal(shell.includes('animate-spin'), false)
})

test('a route without its own skeleton shows a header and an empty body, not another page', () => {
  ;(globalThis as typeof globalThis & { React: typeof React }).React = React
  const markup = renderToStaticMarkup(<NeutralRouteSkeleton />)
  assert.equal(markup.includes('data-slot="app-screen-header"'), true)
  assert.equal(markup.includes('ui-skeleton-line'), false)
})
