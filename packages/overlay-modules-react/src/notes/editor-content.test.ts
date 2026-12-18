import assert from 'node:assert/strict'
import test from 'node:test'
import { NotebookEditorController, type NotebookEditorSaveResult } from '@overlay/app-core'
import { noteHtmlForHydration } from './editor-content'

const original = { _id: 'a', content: '' }
const document = { id: original._id, title: 'Note', content: original.content, revision: '1' }

test('reopening a cached note uses the full saved Markdown even when the live revision is already known', async () => {
  const body = 'x'.repeat(100_000)
  const content = `Five words persist on Mac.\n\n${body} **end**`
  const html = `<p>Five words persist on Mac.</p><p>${body} <strong>end</strong></p>`
  const saved = { ...document, content, revision: '2' }
  const controller = new NotebookEditorController({ save: async () => ({ document: saved }) })
  controller.select(document)
  controller.edit({ content: html })
  await controller.flush()

  assert.equal(controller.receiveRemote(saved), false)
  const snapshot = controller.snapshot()
  assert.equal(snapshot.revision, '2')
  assert.equal(snapshot.dirty, false)
  assert.equal(noteHtmlForHydration(original, snapshot), html)
})

test('reopening during a save and after a conflict keeps the newer local HTML and base revision', async () => {
  let finish!: (result: NotebookEditorSaveResult) => void
  const save = new Promise<NotebookEditorSaveResult>((resolve) => { finish = resolve })
  const controller = new NotebookEditorController({ save: () => save })
  controller.select(document)
  controller.edit({ content: '<p>First</p>' })
  const pending = controller.flush()
  const draft = '<p>First</p><p></p><p>Still typing</p>'
  controller.edit({ content: draft })
  assert.equal(noteHtmlForHydration(original, controller.snapshot()), draft)
  const conflict = { message: 'Changed elsewhere', remoteRevision: '2' }
  finish({ conflict })
  await pending
  assert.equal(noteHtmlForHydration(original, controller.snapshot()), draft)
  assert.deepEqual(controller.snapshot().conflict, conflict)
  assert.equal(controller.snapshot().revision, '1')
  await controller.dispose()
})

test('a saved empty body stays empty and another note never inherits the selected body', () => {
  const controller = new NotebookEditorController({ save: async () => ({}) })
  controller.select(document)
  assert.equal(noteHtmlForHydration({ ...original, content: 'Old text' }, controller.snapshot()), '')
  assert.equal(noteHtmlForHydration({ _id: 'b', content: 'Other' }, controller.snapshot()), '<p>Other</p>')
})
