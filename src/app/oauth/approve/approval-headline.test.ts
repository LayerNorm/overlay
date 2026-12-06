import assert from 'node:assert/strict'
import test from 'node:test'
import { approvalDetail, approvalHeadline } from './ApproveClient'
import { planLine } from '../authorize/AuthorizeClient'

const base = { clientName: 'Claude Code', workspaceName: 'Northwind', memberName: 'Priya Shah', memberEmail: 'priya@example.test', currentRole: 'member' as const, expiresAt: 0 }

test('the approval page says the change in one sentence', () => {
  assert.equal(approvalHeadline({ ...base, action: 'role', newRole: 'admin' }), 'Claude Code wants to make Priya Shah an admin in Northwind')
  assert.equal(approvalHeadline({ ...base, action: 'remove', newRole: null }), 'Claude Code wants to remove Priya Shah from Northwind')
})

test('the consent page says what each plan lets a connected app do', () => {
  assert.match(planLine('free')!, /^Free: Personal scope only, and no cloud runs/)
  assert.match(planLine('personal')!, /need Teams/)
  assert.match(planLine('teams')!, /Personal and Workspace scope/)
  assert.equal(planLine(null), null)
})

test('the line under the headline names the email, so the headline stays short', () => {
  assert.equal(approvalDetail({ ...base, action: 'role', newRole: 'admin' }), 'priya@example.test is a member now.')
  assert.equal(approvalDetail({ ...base, memberEmail: null, action: 'remove', newRole: null }), 'They lose access to the workspace. You can invite them again later.')
})
