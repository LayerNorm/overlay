import { beforeEach, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { createHarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import { createHarnessAuthorizedTools } from './authorized-tools'
import { createNativeHarnessExecutionPorts } from './native-ports'
import { createNativeHarnessTools } from './native-tools'
import { createPersonalHarnessExecutionPorts } from './personal-ports'
import { createPersonalHarnessTools } from './personal-tools'

/**
 * How many full access checks one ordinary tool call makes. Each one loads the run, workspace, room or conversation,
 * grants and model policy, so a new one is a real cost. Raise a number only for a check nothing later repeats.
 */
const { mocks, checked, run } = vi.hoisted(() => {
  const mocks = {
    check: vi.fn(), read: vi.fn(), order: [] as string[], listMessages: vi.fn(), write: vi.fn(),
  }
  return {
    mocks,
    checked: async () => { mocks.order.push('check'); return mocks.check() },
    run: async () => { mocks.order.push('run'); return { ok: true } },
  }
})
vi.mock('server-only', () => ({}))
vi.mock('./native-access', () => ({ refreshNativeHarnessAccess: checked }))
vi.mock('./personal-access', () => ({ refreshPersonalHarnessAccess: checked }))
vi.mock('./state-steps', () => ({
  readHarnessState: mocks.read, applyHarnessOperation: vi.fn(async () => undefined), claimHarnessState: vi.fn(),
  readHarnessEvidence: vi.fn(),
}))
vi.mock('./native-model-ports', () => ({ createNativeHarnessModelPorts: () => ({}) }))
vi.mock('./personal-model-ports', () => ({ createPersonalHarnessModelPorts: () => ({}) }))
vi.mock('./personal-delivery-attach', () => ({ attachPersonalDelivery: vi.fn() }))
vi.mock('./request-usage', () => ({ recordHarnessRequestUsage: vi.fn() }))
vi.mock('@/server/observability/logger', () => ({ logger: { warn: vi.fn() } }))
vi.mock('@/server/bootstrap', () => ({ getOverlayServerContext: () => ({ appData: { repositories: {
  conversationCollaboration: { listMessages: mocks.listMessages },
} } }) }))
vi.mock('@/server/agents/agent-message-stream', async importOriginal => ({
  ...await importOriginal<typeof import('@/server/agents/agent-message-stream')>(),
  persistAgentToolProgress: mocks.write,
}))
vi.mock('@/server/agents/agent-tooling', () => ({
  buildWorkspaceAgentTooling: async () => ({ tools: { read_file: { execute: run, inputSchema: z.object({}).passthrough() } } }),
}))
vi.mock('@/server/conversations/personal-chat-work-tools', () => ({
  executePersonalChatWorkToolResult: async (options: { execute: () => Promise<unknown> }) => options.execute(),
  executePersonalChatWorkTool: run,
  personalChatWorkToolNeedsApproval: async () => false,
}))

const snapshot = {
  ...createHarnessSnapshot({ runId: 'workspace:delivery', goal: 'Read', constraints: [], policy: {
    actorUserId: 'user', workspaceId: 'workspace', allowedToolIds: ['read_file'], requiresPlan: false,
    deadlineAt: Date.now() + 60_000, executionPolicyVersion: 2, spendingMode: 'none', maxCostMicros: 0,
  } }, Date.now()),
  workflowRunId: 'workflow',
}
const definitions = [{ name: 'read_file', inputSchema: { type: 'object', properties: {} }, needsApproval: false }]
const surface = {} as never
const controls = new Set<string>()

const nativeAccess = (runId: string) => ({
  actorUserId: 'user', runId, workflowRunId: 'workflow', workspaceId: 'workspace', principalId: 'person', agentId: 'agent',
  agentPrincipalId: 'agent-principal', conversationId: 'room', agentRunId: 'delivery', userMessageId: 'question',
  assistantMessageId: 'answer', turnId: 'turn',
})

beforeEach(() => {
  mocks.order.length = 0
  mocks.read.mockResolvedValue(snapshot)
  mocks.write.mockResolvedValue(undefined)
  mocks.check.mockResolvedValue({
    agent: { id: 'agent', principalId: 'agent-principal', name: 'Atlas', allowedToolIds: ['files'], permissionMode: 'auto' },
    entitlements: {}, paid: true, sharedRoom: false, latestUserText: 'Read it', runStatus: 'running',
  })
  mocks.listMessages.mockResolvedValue([{
    _id: 'answer', turnId: 'turn', authorKind: 'agent', authorPrincipalId: 'agent-principal', status: 'generating', parts: [],
  }])
})

async function callTool(tools: Parameters<typeof createHarnessAuthorizedTools>[0], ports: Parameters<typeof createHarnessAuthorizedTools>[1]) {
  const tool = createHarnessAuthorizedTools(tools, ports, controls).tools.read_file!
  const options = { toolCallId: 'call', messages: [], context: undefined }
  if (typeof tool.needsApproval === 'function') await tool.needsApproval({}, options as never)
  await tool.execute!({}, options as never)
  const ran = mocks.order.indexOf('run')
  expect(ran).toBeGreaterThan(0)
  return { before: ran, after: mocks.order.length - ran - 1 }
}

function callNativeTool(runId: string) {
  const execution = { access: nativeAccess(runId), context: {
    modelId: 'model', memoryEnabled: false, sharedRoom: false, requestFingerprint: 'request',
  } }
  return callTool(createNativeHarnessTools({ ...execution, definitions }), createNativeHarnessExecutionPorts(execution, surface))
}

test('access checks for one tool call by the agent that owns the reply', async () => {
  expect(await callNativeTool('workspace:delivery')).toEqual({ before: 4, after: 1 })
  expect(mocks.write).toHaveBeenCalledTimes(2)
})

test('access checks for one tool call by a sub-agent', async () => {
  expect(await callNativeTool('sub-agent')).toEqual({ before: 3, after: 0 })
})

test('access checks for one tool call in a personal chat', async () => {
  const execution = {
    access: { actorUserId: 'user', runId: 'run', workflowRunId: 'workflow', conversationId: 'chat', agentRunId: 'delivery',
      workspaceId: 'workspace', principalId: 'person', authentication: { type: 'session' as const } },
    context: { userId: 'user', workspaceId: 'workspace', conversationId: 'chat', effectiveModelId: 'model', baseUrl: 'https://example.test',
      memoryEnabled: false, requestedToolIds: [], turnId: 'turn', requestFingerprint: 'request' },
  }
  expect(await callTool(createPersonalHarnessTools({ ...execution, definitions } as never),
    createPersonalHarnessExecutionPorts(execution as never, surface))).toEqual({ before: 3, after: 0 })
})
