import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MarkdownMessage } from '../MarkdownMessage'
import { localFilePathFromHref, localFilePathFromUrl } from './plugins'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('a link to a file on this computer keeps its path through the sanitizer', () => {
  const html = renderToStaticMarkup(
    <MarkdownMessage text={'## [Watch B](file:///Users/me/Ad%201/B.mp4)\n\n[Exports](file:///Users/me/Ad%201/)'} isStreaming={false} />,
  )
  assert.match(html, /data-local-file="\/Users\/me\/Ad 1\/B\.mp4"/)
  assert.match(html, /data-local-file="\/Users\/me\/Ad 1\/"/)
  assert.doesNotMatch(html, /file:/)
  assert.doesNotMatch(html, /target="_blank"[^>]*data-local-file/)
})

test('only file links on this computer count', () => {
  assert.equal(localFilePathFromUrl('file://localhost/tmp/a.png'), '/tmp/a.png')
  assert.equal(localFilePathFromUrl('file:///C:/Users/me/My%20Work/a.png'), 'C:/Users/me/My Work/a.png')
  assert.equal(localFilePathFromUrl('file://server/share/a.png'), null)
  assert.equal(localFilePathFromUrl('https://example.com/a.png'), null)
  assert.equal(localFilePathFromHref('#overlay-local-file-%2Ftmp%2Fa.png'), '/tmp/a.png')
  assert.equal(localFilePathFromHref('#overlay-local-file-%E0%A4%A'), null)
  assert.equal(localFilePathFromHref('#overlay-webcite-1'), null)
})
