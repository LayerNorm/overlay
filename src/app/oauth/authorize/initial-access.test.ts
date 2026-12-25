import assert from 'node:assert/strict'
import test from 'node:test'
import { initialAccess, shouldOfferAdmin } from './AuthorizeClient'

test('the consent page starts on what one requested scope asks for, and on the middle level otherwise', () => {
  assert.equal(initialAccess('mcp:read'), 'read')
  assert.equal(initialAccess('mcp:full'), 'full')
  assert.equal(initialAccess('mcp:read mcp:write mcp:full'), 'write')
  assert.equal(initialAccess(''), 'write')
  assert.equal(initialAccess('profile email'), 'write')
})

test('Admin is never preselected for an app that lists every scope, but is offered to people who can grant it', () => {
  assert.equal(initialAccess('mcp:read mcp:write mcp:full mcp:admin'), 'write')
  assert.equal(shouldOfferAdmin('write', 'owner'), true)
  assert.equal(shouldOfferAdmin('full', 'admin'), true)
  assert.equal(shouldOfferAdmin('admin', 'owner'), false)
  assert.equal(shouldOfferAdmin('write', 'member'), false)
})
