import assert from 'node:assert/strict'
import test from 'node:test'
import { lazyConvex } from '@/server/database/lazy-convex'
import { localAgentTools } from './local-agent-tools'
import { serveMcpJsonRpc } from './mcp-jsonrpc'

const owner = { grantId: 'connection', userId: 'person', workspaceId: 'work', access: 'full' as const, clientName: 'Assistant' }

test('read, write and private thread credentials cannot dispatch desktop turns', () => {
  assert.deepEqual(localAgentTools({ ...owner, access: 'read' }), {})
  assert.deepEqual(localAgentTools({ ...owner, access: 'write' }), {})
  assert.deepEqual(localAgentTools({ ...owner, agentId: 'private' }), {})
})

test('MCP dispatch pins the principal, rejects extra fields and reports offline without a cloud call', async t => {
  process.env.INTERNAL_API_SECRET = 'test-only'
  const calls: string[] = []
  t.mock.method(lazyConvex, 'mutation', async (path: string, args: Record<string, unknown>) => {
    calls.push(path)
    assert.equal(args.grantId, owner.grantId)
    assert.equal(args.userId, owner.userId)
    assert.equal(args.workspaceId, owner.workspaceId)
    throw new Error('COMPUTER_OFFLINE')
  })
  const send = async (extra: object) => {
    const request = new Request('https://overlay.test/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'ask_local_agent', arguments: { requestId: 'request-1', targetId: 'device-pair', message: 'Hello', ...extra },
      } }),
    })
    const response = await serveMcpJsonRpc(request, {
      serverName: 'overlay', tools: async () => ({ tools: localAgentTools(owner), instructions: '' }),
    })
    return response.text()
  }
  assert.match(await send({}), /COMPUTER_OFFLINE/)
  await send({ userId: 'someone-else' })
  await send({ requestId: 'x' })
  assert.deepEqual(calls, ['mcp/localTurns:sendByServer'])
})
