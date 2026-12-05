import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChatRouteSkeleton, ConversationRouteSkeleton } from './ChatSkeletons'
import { setEarlyComposerDraft, takeEarlyComposerDraft } from '@/features/chat/lib/early-composer-draft'

test('chat and thread loading screens have a real message box that keeps what was typed in an earlier stage', () => {
  for (const html of [renderToStaticMarkup(<ChatRouteSkeleton />), renderToStaticMarkup(<ConversationRouteSkeleton />)]) {
    assert.match(html, /<textarea[^>]*aria-label="Message"/)
    assert.match(html, /placeholder="What do you want to get done\?"/)
  }
  setEarlyComposerDraft({ text: 'draft from the boot screen', focused: false })
  assert.match(renderToStaticMarkup(<ConversationRouteSkeleton />), />draft from the boot screen<\/textarea>/)
  takeEarlyComposerDraft()
})
