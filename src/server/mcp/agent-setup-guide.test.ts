import 'server-only'

import assert from 'node:assert/strict'
import test from 'node:test'
import { agentSetupGuide, agentSetupGuideResponse } from './agent-setup-guide'

test('the setup guide gives agents this deployment\'s MCP address and what stays with their user', () => {
  const guide = agentSetupGuide('https://pr-9.preview.overlay.works')
  assert.ok(guide.includes('claude mcp add --transport http overlay https://pr-9.preview.overlay.works/api/mcp'))
  for (const tool of ['workspace_overview', 'start_plan_change', 'connect_app', 'change_member_role']) assert.ok(guide.includes(tool), tool)
  assert.ok(guide.includes('Choose Admin under What it can do'), 'agents tell their user to choose Admin')
  for (const plan of ['**Free**', '**Personal**', '**Teams**']) assert.ok(guide.includes(plan), plan)
})

test('the guide is served as Markdown', async () => {
  const response = agentSetupGuideResponse(new Request('https://overlay.works/agents'))
  assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8')
  assert.match(await response.text(), /^# Set up Overlay for your user/)
})
