import assert from 'node:assert/strict'
import test from 'node:test'
import { memoryBatches, memoryDay, memoryDetails, memoryFileKind, memoryImportStatus, memoryTime } from './memory-list'

test('memories are grouped and dated by the person’s own calendar days', () => {
  const now = new Date(2026, 11, 28, 1, 0).getTime()
  const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime()
  assert.deepEqual([at(28, 0), at(27, 23), at(26), at(21), at(20)].map(time => memoryDay(time, now)), ['Today', 'Yesterday', 'Last week', 'Last week', 'Earlier'])
  assert.equal(memoryTime(at(27, 15), now), 'Yesterday at 3:00 PM')
  assert.equal(memoryTime(at(25), now), 'Friday')
  assert.equal(memoryTime(at(9), now), 'December 9')
  assert.equal(memoryTime(new Date(2025, 2, 4).getTime(), now), 'March 4, 2025')
})

test('a memory says what it is, where it came from and who can see it', () => {
  const now = new Date(2026, 11, 28, 12, 0).getTime()
  const memory = { topic: 'project' as const, createdAt: new Date(2026, 11, 9).getTime(), mine: true, isPrivate: true, ownerName: 'You', source: 'chat', importedFrom: null, chatTitle: 'Launch' }
  assert.equal(memoryDetails(memory, 'Acme', now), 'Project · From “Launch” · December 9 · Only you can see it')
  assert.equal(memoryDetails({ ...memory, isPrivate: false, importedFrom: 'claude' }, 'Acme', now), 'Project · From Claude · December 9 · Everyone in Acme can see it')
  assert.equal(memoryDetails({ ...memory, mine: false, chatTitle: null, ownerName: 'Maya' }, 'Acme', now), 'Project · December 9 · Saved by Maya')
})

test('an import says how far it is and what was already known', () => {
  const row = { state: 'done', added: 12, skipped: 3, pieces: 4, resumeAt: null }
  assert.deepEqual(memoryImportStatus(row, 0), { title: 'Added 12 memories', detail: 'Skipped 3 you already had.' })
  assert.match(memoryImportStatus({ ...row, state: 'waiting', resumeAt: 120_000 }, 0).detail!, /in 2 minutes/)
})

test('large selections go in batches, and files are read by their kind', () => {
  assert.deepEqual(memoryBatches(Array.from({ length: 401 }, (_, index) => index)).map(batch => batch.length), [200, 200, 1])
  assert.deepEqual(['a.PDF', 'a.docx', 'a.json', 'a.md'].map(name => memoryFileKind(name)), ['server', 'server', 'json', 'text'])
  assert.throws(() => memoryFileKind('a.zip'), /chat export/)
  assert.throws(() => memoryFileKind('a.png'), /can’t read a.png/)
})
