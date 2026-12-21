import assert from 'node:assert/strict'
import test from 'node:test'
import { canExpand, goBack, openPage, pageKey, pagesFrom, pagesShowing, rememberedPage, withoutPreviews } from './thread-panel-pages'

const files = pagesFrom('files')

test('pages open on top of the settings and Back returns through them', () => {
  const open = openPage(files, { kind: 'file', fileId: 'a' })
  assert.deepEqual(open.map(pageKey), ['files', 'file:a'])
  assert.deepEqual(goBack(open), files)
  assert.deepEqual(goBack(files), [])
  assert.deepEqual(goBack([]), [])
  assert.equal(openPage(files, { kind: 'files' }), files, 'the page showing is not opened twice')
})

test('another file or link replaces the one showing', () => {
  const second = openPage(openPage(files, { kind: 'file', fileId: 'a' }), { kind: 'link', url: 'https://overlay.works' })
  assert.deepEqual(second.map(pageKey), ['files', 'link:https://overlay.works'])
})

test('only a thread page is remembered, and switching threads closes files and links', () => {
  assert.equal(rememberedPage(openPage(files, { kind: 'file', fileId: 'a' })), 'files')
  assert.equal(rememberedPage([{ kind: 'model' }]), null)
  assert.deepEqual(withoutPreviews(openPage(files, { kind: 'file', fileId: 'a' })), files)
})

test('a private thread shows the settings instead of a page it does not have', () => {
  assert.deepEqual(pagesShowing(files, ['computer', 'changes']), [])
  assert.deepEqual(pagesShowing([{ kind: 'model' }], []), [{ kind: 'model' }])
})

test('only the computer and web pages widen', () => {
  assert.equal(canExpand({ kind: 'computer' }), true)
  assert.equal(canExpand({ kind: 'model' }), false)
  assert.equal(canExpand(null), false)
})
