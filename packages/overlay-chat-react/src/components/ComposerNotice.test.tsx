import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ComposerNotice, UsageExhaustedNotice, WORKSPACE_BILLING_HREF } from './ComposerNotice'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('a reply stopped by billing links to workspace billing', () => {
  const html = renderToStaticMarkup(<UsageExhaustedNotice />)
  assert.match(html, /Open billing/)
  assert.ok(html.includes(`href="${WORKSPACE_BILLING_HREF.replaceAll('&', '&amp;')}"`))
})

test('the main action comes last and a notice without actions has no buttons', () => {
  const html = renderToStaticMarkup(
    <ComposerNotice action={{ label: 'Use this computer', onSelect() {} }} secondary={{ label: 'Choose a plan', onSelect() {} }}>Why</ComposerNotice>,
  )
  assert.ok(html.indexOf('Choose a plan') < html.indexOf('Use this computer'))
  assert.doesNotMatch(renderToStaticMarkup(<ComposerNotice>Why</ComposerNotice>), /<button/)
})
