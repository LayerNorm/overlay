import assert from 'node:assert/strict'
import test from 'node:test'
import { folderChangeText, placeFolderChanges, savedFolderChange } from './folder-changes'

const messages = [{ id: 'a', createdAt: 10 }, { id: 'b', createdAt: 20 }, { id: 'c', createdAt: 30 }]

test('a change shows between the messages around it, or after the last', () => {
  const placed = placeFolderChanges(messages, [{ at: 15, from: null, to: 'web' }, { at: 40, from: 'web', to: 'docs' }], false)
  assert.deepEqual([...placed.before], [['b', { from: null, to: 'web' }]])
  assert.deepEqual(placed.end, { from: 'web', to: 'docs' })
})

test('changes left with nothing between them join, and one changed back is not shown', () => {
  const changes = [{ at: 11, from: 'web', to: 'docs' }, { at: 21, from: 'docs', to: 'api' }]
  assert.deepEqual([...placeFolderChanges([messages[0]!, messages[2]!], changes, false).before], [['c', { from: 'web', to: 'api' }]])
  const back = [{ at: 11, from: 'web', to: 'docs' }, { at: 12, from: 'docs', to: 'web' }]
  assert.equal(placeFolderChanges(messages, back, false).before.size, 0)
})

test('a change older than the loaded messages waits for them, and a message being sent comes after every change', () => {
  assert.equal(placeFolderChanges(messages, [{ at: 5, from: null, to: 'web' }], true).before.size, 0)
  assert.equal(placeFolderChanges(messages, [{ at: 5, from: null, to: 'web' }], false).before.get('a')?.to, 'web')
  const sending = placeFolderChanges([...messages, { id: 'd', createdAt: 31, pending: true }], [{ at: 90, from: null, to: 'web' }], false)
  assert.equal(sending.before.get('d')?.to, 'web')
})

test('the line names both folders', () => {
  assert.equal(folderChangeText({ from: 'acme-web', to: null }), 'Folder changed from acme-web to no folder')
  assert.deepEqual(savedFolderChange({ metadata: { folderChange: { from: '/a/b', to: null } } }, path => path.slice(3)), { from: 'b', to: null })
  assert.equal(savedFolderChange({}), null)
})

test('a computer change names both places, and says the folder only when it changed too', () => {
  const place = { from: 'Cloud', to: 'MacBook Pro' }
  assert.equal(folderChangeText({ from: 'web', to: 'web', place }), 'Moved from Cloud to MacBook Pro')
  assert.equal(folderChangeText({ from: null, to: 'web', place }), 'Moved from Cloud to MacBook Pro · Folder changed from no folder to web')
  const back = { from: 'MacBook Pro', to: 'Cloud' }
  const moves = [{ at: 11, from: null, to: null, place }, { at: 12, from: null, to: null, place: back }]
  assert.equal(placeFolderChanges(messages, moves, false).before.size, 0)
  assert.deepEqual(placeFolderChanges(messages, moves.slice(0, 1), false).before.get('b'), { from: null, to: null, place })
})
