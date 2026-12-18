import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AttachmentPreviewTray } from './ChatComposerAttachments'

const dataUrl = 'data:image/png;base64,AAAA'
const props = {
  attachedImages: [{ name: 'checkout.png', dataUrl, mimeType: 'image/png' }],
  pendingChatDocuments: [{ clientId: 'doc', name: 'report.pdf', fileIds: ['part1', 'part2'], status: 'ready' as const }],
  setAttachedImages: () => {}, removePendingDocument: () => {},
  onOpenAttachmentPreview: () => {}, onOpenFilePreview: () => {},
}

test('square image and document tiles expose name and type on hover and keyboard focus', () => {
  const html = renderToStaticMarkup(<AttachmentPreviewTray {...props} />)
  assert.match(html, /checkout.png · Image/)
  assert.match(html, /report.pdf · PDF/)
  assert.equal(html.match(/size-20/g)?.length, 2)
  assert.match(html, /group-hover\/tile:opacity-100/)
  assert.match(html, /group-focus-within\/tile:opacity-100/)
  assert.doesNotMatch(html, /disabled=""/)
})

for (const status of ['uploading', 'error'] as const) {
  test(`${status} documents cannot open but can be removed`, () => {
    const html = renderToStaticMarkup(<AttachmentPreviewTray {...props} attachedImages={[]} pendingChatDocuments={[{ ...props.pendingChatDocuments[0]!, status, error: 'Upload failed' }]} />)
    assert.equal(html.match(/disabled=""/g)?.length, 1)
    assert.match(html, /Remove report.pdf/)
    assert.ok(html.includes(status === 'error' ? 'Upload failed' : 'Uploading'))
  })
}
