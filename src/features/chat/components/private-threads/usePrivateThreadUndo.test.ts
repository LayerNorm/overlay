import assert from 'node:assert/strict'
import test from 'node:test'
import { undoConfirmText, undoResultText } from './usePrivateThreadUndo'

test('undo text says what changes and that command changes aren’t covered', () => {
  assert.match(undoConfirmText(1, 'Atlas'), /^Puts back 1 file Atlas wrote/)
  assert.match(undoConfirmText(3, 'Atlas'), /3 files/)
  assert.match(undoConfirmText(3, 'Atlas'), /commands it ran aren’t covered/)
  assert.equal(undoResultText({ restored: ['/a'], removed: ['/b'], skipped: [] }), 'Undid changes to 2 files.')
  assert.equal(undoResultText({ restored: [], removed: [], skipped: [{ path: '/a', reason: 'changed' }] }),
    'Nothing was undone. 1 file changed since and was left as it is.')
  assert.equal(undoResultText({ restored: ['/a'], removed: [], skipped: [{ path: '/b', reason: 'changed' }, { path: '/c', reason: 'changed' }, { path: '/d', reason: 'too_large' }] }),
    'Undid changes to 1 file. 2 files changed since and were left as they are. 1 file couldn’t be put back.')
})
