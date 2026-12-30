/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { createRequire } = require('node:module')
const path = require('node:path')
const test = require('node:test')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
// React and its test renderer have to be the same copy.
const repo = createRequire(path.resolve(root, '../../package.json'))
const React = repo('react')
const { act, create } = repo('react-test-renderer')
globalThis.IS_REACT_ACT_ENVIRONMENT = true

function load(file, mocks = {}, globals = {}) {
  const source = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loaded = { exports: {} }
  const names = Object.keys(globals)
  new Function('require', 'module', 'exports', ...names, source)((id) => {
    assert.ok(Object.hasOwn(mocks, id), 'Unexpected import ' + id)
    return mocks[id]
  }, loaded, loaded.exports, ...names.map((name) => globals[name]))
  return loaded.exports
}

function appState() {
  const listeners = new Set()
  const AppState = { currentState: 'active', addEventListener: (_, listener) => { listeners.add(listener); return { remove: () => listeners.delete(listener) } } }
  return {
    listeners,
    say: (state) => {
      AppState.currentState = state
      listeners.forEach((listener) => listener(state))
    },
    AppState,
  }
}

/** Opens a draft the way a page does, with saves that finish when the test says so. `wrap` builds another hook on it. */
function openDraft(incoming, wrap = (hooks) => hooks.useTextDraft) {
  const app = appState()
  const toasts = []
  const hooks = load('components/files/useTextDraft.ts', {
    react: React, 'react-native': app,
    '../../lib/errorText': { errorText: (cause) => cause.message }, '../motion/Toast': { showToast: (toast) => toasts.push(toast.text) },
  })
  const { AUTOSAVE_MS } = hooks
  const useDraft = wrap(hooks)
  const saves = []
  const onSave = (value) => new Promise((resolve, reject) => saves.push({ value, resolve, reject }))
  let draft
  const Page = (props) => {
    draft = useDraft(props.incoming, onSave)
    return null
  }
  let page
  act(() => { page = create(React.createElement(Page, { incoming })) })
  return {
    app, saves, toasts,
    get draft() { return draft },
    edit: (run) => act(async () => run(draft)),
    arrive: (next) => act(async () => page.update(React.createElement(Page, { incoming: next }))),
    pause: () => act(() => new Promise((resolve) => setTimeout(resolve, AUTOSAVE_MS + 40))),
    leave: () => act(async () => page.unmount()),
  }
}
const FILE = { title: 'Plan', saved: 'One', updatedAt: 10 }

test('a draft saves after typing pauses, against the version it was read at, and later words save next', async () => {
  const page = openDraft(FILE)
  await page.edit((draft) => draft.setBody({ text: 'Two' }))
  assert.equal(page.saves.length, 0)
  await page.pause()
  assert.deepEqual(page.saves[0].value, { title: 'Plan', content: 'Two', expectedUpdatedAt: 10 })
  await page.edit((draft) => draft.setBody({ text: 'Two and three' }))
  await page.pause()
  assert.equal(page.saves.length, 1, 'one save at a time')
  await act(async () => page.saves[0].resolve({ updatedAt: 20 }))
  assert.equal(page.draft.body.text, 'Two and three')
  await page.pause()
  assert.deepEqual(page.saves[1].value, { title: 'Plan', content: 'Two and three', expectedUpdatedAt: 20 })
  await act(async () => page.saves[1].resolve({ updatedAt: 30 }))
  assert.equal(page.draft.busy, false)
  await page.leave()
  assert.equal(page.saves.length, 2, 'nothing left to save on the way out')
})

test('keys typed into a cell before the screen draws again are all saved', async () => {
  const page = openDraft({ title: 'Prices.csv', saved: 'Item,Price\nDesk,$240.00\n', updatedAt: 10 }, (hooks) =>
    load('components/files/useSheetDraft.ts', { react: React, '../../lib/csv': load('lib/csv.ts'), './useTextDraft': hooks }).useSheetDraft)
  await page.edit((sheet) => {
    for (const value of ['', '$', '$2', '$25', '$255']) sheet.onCell(1, 1, value)
  })
  await page.pause()
  assert.equal(page.saves[0].value.content, 'Item,Price\nDesk,$255\n')
  await page.edit((sheet) => {
    sheet.onCell(1, 1, '$26')
    sheet.onCell(1, 0, 'Table')
  })
  await act(async () => page.saves[0].resolve({ updatedAt: 20 }))
  await page.pause()
  assert.equal(page.saves[1].value.content, 'Item,Price\nTable,$26\n')
  await act(async () => page.saves[1].resolve({ updatedAt: 30 }))
  await page.arrive({ title: 'Prices.csv', saved: 'Item,Price\nLamp,$9\n', updatedAt: 40 })
  await page.edit((sheet) => sheet.onCell(1, 1, '$8'))
  await page.pause()
  assert.equal(page.saves[2].value.content, 'Item,Price\nLamp,$8\n', 'typing goes on from the version that arrived')
})

test('a failed save keeps the draft, says so and does not try again in a loop', async () => {
  const page = openDraft(FILE)
  await page.edit((draft) => draft.setBody({ text: 'Mine' }))
  await page.pause()
  await act(async () => page.saves[0].reject(new Error('Offline')))
  assert.equal(page.draft.error, 'Offline')
  assert.equal(page.draft.body.text, 'Mine')
  await page.pause()
  assert.equal(page.saves.length, 1)
  await page.edit((draft) => draft.setBody({ text: 'Mine again' }))
  await page.pause()
  assert.equal(page.saves.length, 2, 'a new edit tries again')
  await act(async () => page.saves[1].reject(new Error('Offline')))
  await page.leave()
  assert.deepEqual(page.saves[2].value, { title: 'Plan', content: 'Mine again', expectedUpdatedAt: 10 }, 'leaving gives it one more try')
  await act(async () => page.saves[2].reject(new Error('Offline')))
  assert.deepEqual(page.toasts, ['Offline'])
})

test('an editor that can no longer be read as text fails the save instead of saving something else', async () => {
  const page = openDraft(FILE)
  await page.edit((draft) => draft.setBody({ text: '<p>x</p>', toText: () => { throw new Error('Unreadable') } }))
  await page.pause()
  assert.equal(page.saves.length, 0)
  assert.equal(page.draft.error, 'Unreadable')
  await page.leave()
  assert.equal(page.saves.length, 0)
})

test('leaving the app or the page saves what is there right away', async () => {
  const page = openDraft(FILE)
  await page.edit((draft) => draft.setBody({ text: 'Half a sent' }))
  page.app.say('background')
  assert.equal(page.saves[0].value.content, 'Half a sent')

  const other = openDraft(FILE)
  await other.edit((draft) => draft.setTitle('Launch'))
  await other.leave()
  assert.deepEqual(other.saves[0].value, { title: 'Launch', content: 'One', expectedUpdatedAt: 10 })
  assert.equal(other.app.listeners.size, 0)
})

test('words written while a save is on its way are still saved when the page is left', async () => {
  const page = openDraft(FILE)
  await page.edit((draft) => draft.setBody({ text: 'Two' }))
  await page.pause()
  await page.edit((draft) => draft.setBody({ text: 'Two and three' }))
  await page.leave()
  assert.equal(page.saves.length, 1, 'waits for the version before it')
  await act(async () => page.saves[0].resolve({ updatedAt: 20 }))
  assert.deepEqual(page.saves[1].value, { title: 'Plan', content: 'Two and three', expectedUpdatedAt: 20 })
  await act(async () => page.saves[1].reject(new Error('Offline')))
  assert.deepEqual(page.toasts, ['Offline'], 'words that could not be saved are not lost in silence')

  const same = openDraft(FILE)
  await same.edit((draft) => draft.setBody({ text: 'Two' }))
  await same.pause()
  await same.leave()
  await act(async () => same.saves[0].resolve({ updatedAt: 20 }))
  assert.equal(same.saves.length, 1, 'the same words are not sent twice')
})

test('a note saved on the way to the background goes on from that version', async () => {
  const page = openDraft(FILE)
  await page.edit((draft) => draft.setBody({ text: 'Two' }))
  await act(async () => { page.app.say('inactive'); page.app.say('background') })
  assert.equal(page.saves.length, 1)
  await act(async () => page.saves[0].resolve({ updatedAt: 20 }))
  await page.pause()
  assert.equal(page.saves.length, 1)
  await page.edit((draft) => draft.setBody({ text: 'Three' }))
  await page.pause()
  assert.equal(page.saves[1].value.expectedUpdatedAt, 20)
})

test("someone else's version shows when nothing is unsaved, and never replaces a draft by itself", async () => {
  const page = openDraft(FILE)
  await page.arrive({ title: 'Plan', saved: 'Theirs', updatedAt: 11 })
  assert.equal(page.draft.body.text, 'Theirs')
  await page.edit((draft) => draft.setBody({ text: 'Mine' }))
  await page.arrive({ title: 'Plan', saved: 'Theirs, later', updatedAt: 12 })
  assert.equal(page.draft.body.text, 'Mine')
  await page.pause()
  assert.equal(page.saves[0].value.expectedUpdatedAt, 11, 'the server can still refuse it')
  await act(async () => page.saves[0].reject(new Error('Changed')))
  assert.equal(page.draft.conflict, true)
  await page.edit((draft) => draft.keepMine())
  await page.pause()
  assert.deepEqual(page.saves[1].value, { title: 'Plan', content: 'Mine', expectedUpdatedAt: 12 })
  await act(async () => page.saves[1].reject(new Error('Changed')))
  await page.arrive({ title: 'Plan', saved: 'Theirs, last', updatedAt: 13 })
  await page.edit((draft) => draft.useTheirs())
  assert.equal(page.draft.body.text, 'Theirs, last')
  assert.equal(page.draft.error, null)
})

test('a rename elsewhere does not disturb words being written', async () => {
  const page = openDraft(FILE)
  await page.edit((draft) => draft.setBody({ text: 'Mine' }))
  await page.arrive({ title: 'Launch plan', saved: 'One', updatedAt: 15 })
  assert.equal(page.draft.title, 'Launch plan')
  assert.equal(page.draft.body.text, 'Mine')
  await page.pause()
  assert.deepEqual(page.saves[0].value, { title: 'Launch plan', content: 'Mine', expectedUpdatedAt: 15 })
})

function openDeletes({ fails = false } = {}) {
  const app = appState()
  const calls = [], toasts = [], alerts = [], timers = new Map()
  let nextTimer = 0
  const deletes = load('components/files/pendingDelete.ts', {
    'react-native': { ...app, Alert: { alert: (title) => alerts.push(title) }, AccessibilityInfo: { isScreenReaderEnabled: async () => false } },
    '../../services/appApi': { appJson: async (url, options) => { calls.push({ url, ...options }); if (fails) throw new Error('No') } },
    '../../lib/errorText': { errorText: (_, text) => text },
    '../../lib/store': { createStore: (value) => ({ get: () => value, set: (next) => { value = next }, use: () => value }) },
    '../motion/Toast': { UNDO_MS: 5_000, showToast: (toast) => toasts.push(toast) },
  }, { setTimeout: (run) => { timers.set(++nextTimer, run); return nextTimer }, clearTimeout: (id) => timers.delete(id) })
  return { ...deletes, app, calls, toasts, alerts, elapse: () => { for (const [id, run] of [...timers]) { timers.delete(id); run() } } }
}
const settled = () => new Promise((resolve) => setImmediate(resolve))

test('a deleted file leaves at once, is only deleted when the toast has gone, and Undo keeps it', async () => {
  const files = openDeletes()
  files.deleteWithUndo([{ _id: 'a', name: 'A' }], 'w1')
  assert.ok(files.useDeletedFiles().has('a'))
  assert.equal(files.calls.length, 0)
  files.toasts[0].undo()
  assert.ok(!files.useDeletedFiles().has('a'))
  files.elapse()
  files.app.say('background')
  assert.equal(files.calls.length, 0)

  files.deleteWithUndo([{ _id: 'a', name: 'A' }], 'w1')
  files.elapse()
  assert.deepEqual(files.calls, [{ url: '/api/v1/files', workspaceId: 'w1', method: 'DELETE', json: { fileId: 'a' } }])
  assert.ok(files.useDeletedFiles().has('a'))
  files.toasts.at(-1).undo()
  await settled()
  assert.equal(files.calls.length, 1)
  assert.match(files.toasts.at(-1).text, /already deleted/i)
})

test('leaving the app or deleting another file finishes the first delete once, and a failure brings the file back', async () => {
  const files = openDeletes()
  files.deleteWithUndo([{ _id: 'a', name: 'A' }], 'w1')
  files.deleteWithUndo([{ _id: 'b', name: 'B' }], 'w1')
  assert.deepEqual(files.calls.map((call) => call.json.fileId), ['a'])
  files.app.say('inactive')
  assert.equal(files.calls.length, 1, 'a glance at the app switcher is not leaving')
  files.app.say('background')
  files.elapse()
  assert.deepEqual(files.calls.map((call) => call.json.fileId), ['a', 'b'])

  const failing = openDeletes({ fails: true })
  failing.deleteWithUndo([{ _id: 'a', name: 'A' }], 'w1')
  failing.elapse()
  await settled()
  assert.ok(!failing.useDeletedFiles().has('a'))
  assert.equal(failing.alerts.length, 1)
})

test('a sheet saves against its version and never takes a later change by someone else for its own', async () => {
  const sent = []
  let stored = { updatedAt: 20, textContent: 'a,2' }
  const { saveFileText } = load('lib/fileText.ts', {
    '@overlay/app-core/file-viewer': {},
    '../services/appApi': { getRequestWorkspaceId: () => 'w1', appJson: async (url, options) => sent.push(options) },
    '../services/filesService': { getFileAfter: async (_id, version) => { assert.equal(version, 10); return stored } },
    '../services/knowledgeService': { getKnowledgeFileContent: async () => 'large' },
  })
  assert.deepEqual(await saveFileText('f', 'a,2', 10), { updatedAt: 20 })
  assert.deepEqual(sent[0].json, { fileId: 'f', content: 'a,2', expectedUpdatedAt: 10 })
  stored = { updatedAt: 21, textContent: 'a,3' }
  await assert.rejects(saveFileText('f', 'a,2', 10), /changed somewhere else/)
  stored = { updatedAt: 22, textInObjectStore: true }
  assert.deepEqual(await saveFileText('f', 'large', 10), { updatedAt: 22 })
})

test('the line under a file says what it is, or when a note was last written in', () => {
  const { fileMeta } = load('lib/fileKinds.ts')
  const now = new Date(2026, 5, 10, 12).getTime()
  assert.equal(fileMeta({ name: 'Q1.csv', sizeBytes: 6000, updatedAt: 0 }, now), 'Spreadsheet, 6 KB')
  assert.equal(fileMeta({ name: 'coast.jpg', sizeBytes: 3_250_586, updatedAt: 0 }, now), 'Photo, 3.1 MB')
  assert.equal(fileMeta({ name: 'x.bin', updatedAt: 0 }, now), 'File')
  assert.equal(fileMeta({ name: 'Plan', kind: 'note', updatedAt: now - 12 * 60_000 }, now), 'Edited 12 min ago')
  assert.equal(fileMeta({ name: 'Plan', kind: 'note', updatedAt: now + 5000 }, now), 'Edited just now')
  assert.equal(fileMeta({ name: 'Plan', kind: 'note', updatedAt: now - 3 * 86_400_000 }, now), 'Edited Jun 7')
})
