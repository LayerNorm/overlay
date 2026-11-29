import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chromeBrowserVariants, enrollmentRequestSchema, filesystemGrantSchema, localToolRequestSchema,
} from '@layernorm/overlay-agent-bridge-protocol'
import type { AgentEnvironment } from '@overlay/workspace-contracts'
import { allowedOverlayToolIdsForTurn } from '@overlay/tools-core/exposure-policy'
import { toolRequiresApproval } from '@overlay/tools-core/policy'
import { chromeBrowserNote } from '@/server/agent/shared-agent-instructions'
import { withoutSharedRoomWithheldTools } from '@/server/tools/shared-room-policy'
import { HARNESS_WITHHELD_TOOL_IDS } from '@/server/mcp/mcp-tool-adapter'
import { MCP_ACCESS_LEVELS, MCP_EXTERNAL_WITHHELD_TOOL_IDS, mcpToolGrantFor } from '@/shared/mcp/access'
import { browserRefusal, browserUnavailableMessage, executeChromeBrowser } from '@/server/tools/tools/browser-executes'
import { BrowserService } from './BrowserService'

const NOW = 1_800_000_000_000

function browser(overrides: Partial<AgentEnvironment> = {}): AgentEnvironment {
  return {
    id: 'env-chrome', workspaceId: 'ws-1', kind: 'browser', name: 'Chrome on macOS', status: 'online',
    approvedByUserId: 'user-1', approvedAt: 1, lastSeenAt: NOW, createdAt: 1, updatedAt: 1, filesystemGrant: { mode: 'none' },
    capabilities: { browserTools: { version: 1, browser: 'chrome', os: 'mac' } }, ...overrides,
  }
}

function service(environments: AgentEnvironment[], sent: unknown[] = []) {
  return new BrowserService({
    channel: { execute: async (input) => { sent.push(input); return { tabId: 7, url: 'https://example.com/' } } },
    listEnvironments: async () => environments,
    agentName: async () => 'Atlas',
    now: () => NOW,
  })
}

const me = { workspaceId: 'ws-1', userId: 'user-1' }

test('only the person’s own approved, online browser is used, most recently seen first', async () => {
  assert.equal((await service([browser({ id: 'old', lastSeenAt: NOW - 5_000 }), browser()]).findForUser(me))?.environmentId, 'env-chrome')
  for (const unusable of [
    browser({ approvedByUserId: 'user-2' }),
    browser({ status: 'pending' }),
    browser({ status: 'revoked' }),
    browser({ revokedAt: NOW }),
    browser({ capabilities: {} }),
    browser({ lastSeenAt: NOW - 60 * 60_000 }),
    // A Mac is never a browser, even if it claims to be one.
    browser({ kind: 'local' }),
  ]) assert.equal(await service([unusable]).findForUser(me), null)
})

test('the reason names the person’s own browser only', async () => {
  assert.deepEqual(await service([browser({ approvedByUserId: 'user-2' })]).unavailableReason(me), { kind: 'not_set_up' })
  const offline = await service([browser({ lastSeenAt: NOW - 3_600_000 })]).unavailableReason(me)
  assert.match(browserUnavailableMessage(offline, NOW), /"Chrome on macOS" is offline: it last checked in 1 hour ago/)
})

test('a call carries the agent’s stored name and its run', async () => {
  const sent: Array<{ request: unknown }> = []
  await service([browser()], sent).execute({
    browser: { environmentId: 'env-chrome', workspaceId: 'ws-1', name: 'Chrome' }, userId: 'user-1', agentId: 'a1', runId: 'turn-1', sessionId: 'chat-1',
    action: { action: 'new_tab', url: 'https://www.youtube.com/' },
  })
  assert.deepEqual(sent[0]!.request, {
    kind: 'browser', agentName: 'Atlas', runId: 'turn-1', sessionId: 'chat-1', input: { action: 'new_tab', url: 'https://www.youtube.com/' },
  })
})

test('shared rooms and automations are refused before any browser is looked up', async () => {
  assert.equal(browserRefusal({ workspaceId: 'ws-1' }), null)
  for (const options of [{ sharedRoom: true }, { automationId: 'auto-1' }, { computerApprovalContext: 'automation' as const }]) {
    assert.ok(browserRefusal({ workspaceId: 'ws-1', ...options }))
    const result = await executeChromeBrowser({ userId: 'user-1', workspaceId: 'ws-1', turnId: 't', ...options }, { action: 'tabs' })
    assert.equal(result.success, false)
  }
})

test('rooms and outside apps are never offered the browser', () => {
  assert.deepEqual(withoutSharedRoomWithheldTools(['chrome_browser', 'read_file']), ['read_file'])
  assert.ok(HARNESS_WITHHELD_TOOL_IDS.has('chrome_browser'))
  assert.ok(MCP_EXTERNAL_WITHHELD_TOOL_IDS.includes('chrome_browser'))
  for (const level of MCP_ACCESS_LEVELS) assert.equal(mcpToolGrantFor(level).includes('chrome_browser'), false)
})

test('asking for "my browser" or Chrome offers the tool even when none is connected, but never in an automation', () => {
  const offered = (latestUserText: string, rest = {}) => allowedOverlayToolIdsForTurn({ latestUserText, ...rest }).includes('chrome_browser')
  for (const text of ['Open YouTube on my browser and play November Rain.', 'Check my orders in Chrome', 'use Chrome for this']) {
    assert.equal(offered(text), true, text)
    assert.equal(offered(text, { automationExecution: true }), false, text)
    assert.equal(offered(text, { automationMode: true }), false, text)
  }
  for (const text of ['Which browser is fastest?', 'What is chrome plating?', 'Write a note about my day']) assert.equal(offered(text), false, text)
})

test('agents are told to use the person’s browser, not another, only when they have the tool', () => {
  assert.equal(chromeBrowserNote(new Set(['computer_browser'])), '')
  assert.match(chromeBrowserNote(new Set(['chrome_browser'])), /never use a Computer, a connected app or a cloud browser service instead/)
})

test('typing, choosing, keys and confirmed clicks ask first; reading and opening do not', () => {
  const asks = (input: unknown) => toolRequiresApproval('chrome_browser', input)
  for (const input of [
    { action: 'type', ref: 'r', text: 'x' }, { action: 'select', ref: 'r', value: 'x' }, { action: 'press', keys: 'Enter' },
    { action: 'click', ref: 'r', confirm: true },
  ]) assert.equal(asks(input), true, input.action)
  for (const input of [{ action: 'snapshot' }, { action: 'click', ref: 'r' }, { action: 'new_tab', url: 'https://example.com' }]) {
    assert.equal(asks(input), false, input.action)
  }
})

test('requests are strict: web addresses only, no extra fields', () => {
  for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings', 'data:text/html,x']) {
    assert.equal(chromeBrowserVariants.safeParse({ action: 'navigate', url }).success, false, url)
  }
  assert.equal(chromeBrowserVariants.safeParse({ action: 'snapshot', script: 'x' }).success, false)
  assert.equal(localToolRequestSchema.safeParse({ kind: 'browser', input: { action: 'eval' }, agentName: 'A', runId: 'r', sessionId: 's' }).success, false)
})

test('a browser cannot enroll as a machine, a machine cannot enroll as a browser, and hosts refuse a browser’s grant', () => {
  const enrollment = (kind: string, capabilities: Record<string, unknown>) => enrollmentRequestSchema.safeParse({
    code: 'c'.repeat(32), name: 'x', publicKey: 'k'.repeat(80), hostVersion: '1', platform: 'mac', kind,
    capabilities: { protocolVersion: 1, hostVersion: '1', platform: 'mac', ...capabilities },
  }).success
  const browserTools = { browserTools: { version: 1, browser: 'chrome', os: 'mac' } }
  const localTools = { localTools: { version: 1, os: 'darwin', features: [], homeDirectory: '/Users/x' }, filesystem: { mode: 'all_user_files' } }
  assert.equal(enrollment('browser', browserTools), true)
  assert.equal(enrollment('local', localTools), true)
  assert.equal(enrollment('local', browserTools), false)
  assert.equal(enrollment('browser', localTools), false)
  assert.equal(filesystemGrantSchema.safeParse({ mode: 'none' }).success, false)
})
