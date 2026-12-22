import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_AGENT_RIGHT_SIDEBAR_PREFERENCES,
  THREAD_PANEL_MIN_WIDTH,
  parseAgentRightSidebarPreferences,
} from './agent-right-sidebar-preferences'

test('missing or malformed preferences fall back to a closed panel on the agent\'s settings', () => {
  assert.equal(DEFAULT_AGENT_RIGHT_SIDEBAR_PREFERENCES.page, null)
  assert.deepEqual(parseAgentRightSidebarPreferences(null), DEFAULT_AGENT_RIGHT_SIDEBAR_PREFERENCES)
  assert.deepEqual(parseAgentRightSidebarPreferences('open'), DEFAULT_AGENT_RIGHT_SIDEBAR_PREFERENCES)
})

test('a stored page is kept only when it is one the panel has, and the width has a minimum', () => {
  assert.deepEqual(parseAgentRightSidebarPreferences({ open: true, page: 'files', width: 500.4, expanded: true }),
    { open: true, page: 'files', width: 500, expanded: true })
  assert.equal(parseAgentRightSidebarPreferences({ page: 'model' }).page, null)
  assert.equal(parseAgentRightSidebarPreferences({ width: 100 }).width, THREAD_PANEL_MIN_WIDTH)
})
