import 'server-only'

import assert from 'node:assert/strict'
import test from 'node:test'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { connectOverlayTools, withOverlayTools } from '../../../packages/overlay-agent-host/src/private-threads-overlay-tools'
import { browserUnavailableMessage } from '@/server/tools/tools/browser-executes'
import type { McpPrincipal } from './McpAccessService'
import { serveMcpJsonRpc } from './mcp-jsonrpc'
import { withAsksFirst } from './overlay-mcp-server'
import { BROWSER_NEEDS_NEWER_DESKTOP, privateThreadBrowserTool } from './private-thread-browser'

const principal = {
  grantId: 'private:user-1:agent-1', userId: 'user-1', workspaceId: 'ws-1', access: 'full', clientName: 'Private thread', agentId: 'agent-1',
  directRequest: { at: 1_000, runId: 'private_run-1' },
} as McpPrincipal & { directRequest: { at: number; runId: string } }
const definition = tool({ description: 'Chrome', inputSchema: z.object({ action: z.string() }).passthrough(), execute: async () => ({}) }) as ToolSet[string]

type Call = [options: Record<string, unknown>, input: unknown]

/** The real Agent Host client talking to the real MCP server; only the browser itself is made up. */
async function connect(answer: unknown, options: { oldHost?: boolean } = {}) {
  const calls: Call[] = []
  const overlay = await connectOverlayTools({ url: 'https://overlay.example/api/mcp', token: 't' }, {
    signal: new AbortController().signal,
    onUnavailable: (reason) => assert.fail(reason),
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers)
      if (options.oldHost) headers.delete('x-overlay-asks-browser')
      const request = new Request(input, { ...init, headers })
      const acting = withAsksFirst(principal, request) as typeof principal
      return await serveMcpJsonRpc(request as never, {
        serverName: 'overlay',
        tools: async () => ({ instructions: '', tools: { chrome_browser: privateThreadBrowserTool(definition, acting, (async (...call: Call) => { calls.push(call); return answer }) as never) } }),
        logContext: {},
      } as never)
    }) as typeof fetch,
  })
  assert.ok(overlay)
  const call = async (input: unknown) => await (overlay.tools.chrome_browser as { execute: (input: unknown, options: unknown) => Promise<{ content: Array<Record<string, unknown>> }> })
    .execute(input, { toolCallId: 'c1', messages: [] })
  return { overlay, calls, call }
}

test('a thread on this computer reaches the person’s own Chrome, as one run per turn', async () => {
  const { calls, call } = await connect({ success: true, action: 'tabs', result: { tabs: [] }, text: 'Open tabs (1)' })
  const result = await call({ action: 'tabs' })
  assert.match(String(result.content[0]!.text), /Open tabs \(1\)/)
  const [options, input] = calls[0]!
  assert.deepEqual(input, { action: 'tabs' })
  assert.deepEqual(options, {
    userId: 'user-1', workspaceId: 'ws-1', agentId: 'agent-1', computerApprovalContext: 'work', directRequestAt: 1_000,
    turnId: 'private_run-1', conversationId: 'private:agent-1',
  })
})

test('a screenshot arrives as a picture, not as bytes in text', async () => {
  const { call } = await connect({ success: true, action: 'screenshot', result: {}, text: 'Screenshot', image: new Uint8Array([1, 2, 3]) })
  const { content } = await call({ action: 'screenshot' })
  assert.deepEqual(content.map((part) => part.type), ['text', 'image'])
  assert.equal(content[1]!.data, 'AQID')
})

test('an Agent Host that cannot ask first never types in Chrome, but can still read it', async () => {
  const { calls, call } = await connect({ success: true, action: 'x', text: 'ok' }, { oldHost: true })
  const typed = await call({ action: 'type', ref: 'r', text: 'hello' })
  assert.ok(String(typed.content[0]!.text).includes(BROWSER_NEEDS_NEWER_DESKTOP.slice(0, 60)))
  assert.equal(calls.length, 0)
  await call({ action: 'snapshot' })
  assert.equal(calls.length, 1)
})

test('in Ask mode typing waits for the person and reading does not; Chrome connected directly is offered once', async () => {
  const { overlay } = await connect({ success: true, action: 'x', text: 'ok' })
  const asks = (approvalMode: 'ask' | 'auto', input: unknown) => {
    const needs = (withOverlayTools({}, overlay, { approvalMode }).chrome_browser as { needsApproval: boolean | ((input: unknown) => boolean) }).needsApproval
    return typeof needs === 'function' ? needs(input) : needs
  }
  assert.equal(asks('ask', { action: 'type', ref: 'r', text: 'x' }), true)
  assert.equal(asks('ask', { action: 'click', ref: 'r', confirm: true }), true)
  assert.equal(asks('ask', { action: 'snapshot' }), false)
  assert.equal(asks('auto', { action: 'type', ref: 'r', text: 'x' }), false)
  const direct = withOverlayTools({}, overlay, { approvalMode: 'ask', localMcpTools: { OverlayChrome__chrome_browser: definition } })
  assert.equal('chrome_browser' in direct, false)
})

test('when no Chrome is connected the agent is told what to turn on, and never to take over the screen', () => {
  for (const reason of [{ kind: 'not_set_up' }, { kind: 'offline', name: 'Chrome on macOS' }, { kind: 'paused', name: 'Chrome on macOS' }, { kind: 'connected_later' }] as const) {
    assert.match(browserUnavailableMessage(reason), /Do not use another browser or the screen instead/, reason.kind)
  }
})
