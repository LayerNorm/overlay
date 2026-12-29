import assert from 'node:assert/strict'
import test from 'node:test'
import type { AgentEnvironmentResource } from '@overlay/api-client'
import { shouldMoveConnection, threadMarks } from './this-computer-link'

const WORK = '/Users/sam/Overlay Files'
const status = { environmentId: 'elsewhere', hostState: 'running', keepAvailable: true, computerName: 'MacBook Pro', workFolder: WORK }
const row = (overrides: Partial<AgentEnvironmentResource> = {}) => ({
  id: 'here', workspaceId: 'ws', kind: 'local', name: 'MacBook Pro', status: 'offline', platform: 'darwin 27.2.0', approvedByUserId: 'sam',
  filesystemGrant: { mode: 'selected_roots', roots: [WORK] }, ...overrides,
}) as AgentEnvironmentResource
const moves = (environments: AgentEnvironmentResource[], changed = {}) =>
  shouldMoveConnection({ status: { ...status, ...changed }, platform: 'darwin', userId: 'sam', environments })

test('a computer connected elsewhere comes back to a workspace it was connected to', () => {
  assert.equal(moves([row()]), true)
})

test('it stays put where it was never connected, is off, was removed, or belongs to someone else', () => {
  assert.equal(moves([]), false)
  assert.equal(moves([row({ pausedAt: 1 })]), false)
  assert.equal(moves([row({ status: 'revoked', revokedAt: 1 } as never)]), false)
  assert.equal(moves([row({ approvedByUserId: 'kim' })]), false)
  assert.equal(moves([row({ name: 'Studio' })]), false)
  // Removed here just now: other old rows of it never bring it back.
  assert.equal(moves([row(), row({ id: 'elsewhere', status: 'revoked', revokedAt: 1 } as never)]), false)
})

test('it stays put when its owner stopped it or never connected it', () => {
  assert.equal(moves([row()], { keepAvailable: false, hostState: 'idle' }), false)
  assert.equal(moves([row()], { environmentId: null }), false)
})

test('it comes back after signing out and in, which clears the setting while the host still serves', () => {
  assert.equal(moves([row()], { keepAvailable: false }), true)
})

test('marks depend on the person and never show the thread', async () => {
  const [mine] = await threadMarks('sam', ['private_abc'])
  const [other] = await threadMarks('kim', ['private_abc'])
  assert.match(mine!, /^[a-f0-9]{64}$/)
  assert.notEqual(mine, other)
})
