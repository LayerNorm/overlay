import assert from 'node:assert/strict'
import test from 'node:test'
import { slackFlowPath, slackPersonAccess } from './slack-connect'

test('switching a person saves only what differs from the rule', () => {
  assert.deepEqual(slackPersonAccess('everyone', null), { canAsk: true, next: 'blocked' })
  assert.deepEqual(slackPersonAccess('everyone', 'blocked'), { canAsk: false, next: null })
  assert.deepEqual(slackPersonAccess('specific', null), { canAsk: false, next: 'allowed' })
  assert.deepEqual(slackPersonAccess('specific', 'allowed'), { canAsk: true, next: null })
})

test('the Slack address carries the workspace and where to come back', () => {
  assert.equal(slackFlowPath('link', 'w 1', '/auth/native/connected'), '/api/v1/integrations/slack/link?workspaceId=w+1&returnTo=%2Fauth%2Fnative%2Fconnected')
})
