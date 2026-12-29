import assert from 'node:assert/strict'
import test from 'node:test'
import { computerPageOpen, COMPUTER_PAGE_WINDOW_MS, groupComputers } from './your-computers'
import { fitReplyBodies, remoteThreadError } from './remote-thread'

const mac = (id: string, extra = {}) => ({
  id, kind: 'local', name: 'MacBook Pro', status: 'offline', platform: 'darwin arm64', lastSeenAt: 1, createdAt: 1,
  filesystemGrant: { mode: 'selected_roots', roots: ['/Users/sam/Overlay Files'] }, ...extra,
})

test('several connections of one Mac are one entry, led by the online one', () => {
  const { computers, browsers } = groupComputers([
    mac('a', { lastSeenAt: 9 }), mac('b', { status: 'online', lastSeenAt: 5 }), mac('c'),
    { id: 'chrome', kind: 'browser', name: 'Chrome', status: 'online', computerEnvironmentId: 'c' },
    { id: 'other', kind: 'browser', name: 'Chrome', status: 'online' },
  ])
  assert.deepEqual(computers.map((group) => group.rows.map(({ id }) => id)), [['b', 'a', 'c']])
  assert.deepEqual(computers[0]!.browsers.map(({ id }) => id), ['chrome'])
  assert.deepEqual(browsers.map(({ id }) => id), ['other'])
})

test('another name, system or home folder is another computer', () => {
  const { computers } = groupComputers([
    mac('a'), mac('b', { name: 'Studio' }), mac('c', { platform: 'win32 x64' }),
    mac('d', { filesystemGrant: { mode: 'selected_roots', roots: ['/Users/kim/Overlay Files'] } }),
  ])
  assert.equal(computers.length, 4)
})

test('a page counts as open for a while after it last said so', () => {
  assert.equal(computerPageOpen({}, 1_000_000), false)
  assert.equal(computerPageOpen({ remoteSeenAt: 1_000_000 - COMPUTER_PAGE_WINDOW_MS }, 1_000_000), true)
  assert.equal(computerPageOpen({ remoteSeenAt: 999_999 - COMPUTER_PAGE_WINDOW_MS }, 1_000_000), false)
})

test('a reply too large for one update keeps its newest messages', () => {
  assert.deepEqual(fitReplyBodies(['aaaa', 'bb', 'cc'], 4), ['bb', 'cc'])
})

test('errors read as plain sentences', () => {
  assert.match(remoteThreadError(new Error('Uncaught ConvexError: COMPUTER_OFF')), /off for agents/)
  assert.match(remoteThreadError(new Error('socket')), /Try again/)
})
