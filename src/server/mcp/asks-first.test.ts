import 'server-only'

import assert from 'node:assert/strict'
import test from 'node:test'
import { withAsksFirst } from './overlay-mcp-server'
import type { McpPrincipal } from './McpAccessService'

const thread = { userId: 'user-1', workspaceId: 'ws-1', grantId: 'grant-1', agentId: 'agent-1' } as McpPrincipal
const asking = new Request('https://overlay.works/api/mcp', { headers: { 'x-overlay-asks-first': '1' } })
const plain = new Request('https://overlay.works/api/mcp')

test('only a private thread whose host asks first gets the tools that need asking', () => {
  assert.equal(withAsksFirst(thread, asking).asksFirst, true)
  // An older Agent Host doesn't send the header, so it never gets them.
  assert.equal(withAsksFirst(thread, plain).asksFirst, undefined)
  // Any other MCP client can't claim it: it has no thread's agent.
  const { agentId: _agentId, ...client } = thread
  assert.equal(withAsksFirst(client as McpPrincipal, asking).asksFirst, undefined)
})
