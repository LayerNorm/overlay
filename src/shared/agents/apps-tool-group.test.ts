import assert from 'node:assert/strict'
import test from 'node:test'
import { AGENT_TOOL_GROUPS, DEFAULT_AGENT_TOOL_GROUP_IDS, enabledAgentToolGroupIds, toolIdsForEnabledGroups } from './tool-groups'

test('the Apps group holds the app tools and is on for full-toolbox agents', () => {
  const apps = AGENT_TOOL_GROUPS.find((group) => group.id === 'apps')
  assert.deepEqual(apps?.toolIds, ['list_apps', 'get_app', 'save_app', 'update_app'])
  assert.ok(DEFAULT_AGENT_TOOL_GROUP_IDS.includes('apps'))
  assert.deepEqual([...enabledAgentToolGroupIds(toolIdsForEnabledGroups(new Set(['apps'])))], ['apps'])
})

test('agents saved before Apps existed get the app tools with the rest of the full toolbox', async () => {
  const { normalizeAgentToolGrant } = await import('./tool-groups')
  const granted = normalizeAgentToolGrant(['create_automation', 'generate_video', 'interactive_browser_session'])
  for (const id of ['list_apps', 'get_app', 'save_app', 'update_app']) assert.ok(granted.includes(id), id)
})
