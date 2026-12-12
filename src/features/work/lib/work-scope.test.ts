import assert from 'node:assert/strict'
import test from 'node:test'

import { isAgentInWorkScope } from './work-scope'

test('personal work only offers personal agents', () => {
  assert.equal(isAgentInWorkScope({ agentVisibility: 'creator' }, 'personal'), true)
  assert.equal(isAgentInWorkScope({ agentVisibility: 'workspace' }, 'personal'), false)
  assert.equal(isAgentInWorkScope({}, 'personal'), false)
})

test('workspace work only offers workspace agents', () => {
  assert.equal(isAgentInWorkScope({ agentVisibility: 'workspace' }, 'workspace'), true)
  assert.equal(isAgentInWorkScope({}, 'workspace'), true)
  assert.equal(isAgentInWorkScope({ agentVisibility: 'creator' }, 'workspace'), false)
})
