import assert from 'node:assert/strict'
import test from 'node:test'
import { peekEarlyComposerDraft, setEarlyComposerDraft, takeEarlyComposerDraft } from './early-composer-draft'

test('loading stages see the early text; only the first real composer takes it', () => {
  setEarlyComposerDraft({ text: 'summarize my week', focused: true })
  assert.deepEqual(peekEarlyComposerDraft(), { text: 'summarize my week', focused: true })
  assert.deepEqual(peekEarlyComposerDraft(), { text: 'summarize my week', focused: true })
  assert.deepEqual(takeEarlyComposerDraft(), { text: 'summarize my week', focused: true })
  assert.deepEqual(takeEarlyComposerDraft(), { text: '', focused: false })
  assert.deepEqual(peekEarlyComposerDraft(), { text: '', focused: false })
})
