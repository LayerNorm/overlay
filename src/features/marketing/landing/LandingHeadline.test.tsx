import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LandingHeadline } from './LandingHeadline'

test('the hero headline names Overlay as AI teammates for teams', () => {
  const html = renderToStaticMarkup(<LandingHeadline />)
  assert.equal(html, '<h1 class="h1">AI teammates<span class="br-md"></span> that work with your team</h1>')
})
