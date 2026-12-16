import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LinkPreviewPanel, LinkPreviewTab } from './LinkPreviewPanel'

for (const Preview of [LinkPreviewPanel, LinkPreviewTab]) {
  test(`${Preview.name} plays signed video links and keeps web pages sandboxed`, () => {
    const render = (url: string) => renderToStaticMarkup(<Preview url={url} onClose={() => {}} />)
    assert.match(render('https://example.org/test.MP4?sig=123'), /<video [^>]*controls/)
    assert.match(render('https://example.org/web?name=test.mp4'), /<iframe [^>]*sandbox=/)
    assert.doesNotMatch(render('javascript:test.mp4'), /<iframe|<video/)
  })
}
