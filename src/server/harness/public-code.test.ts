import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import type { SandboxRuntime } from '@overlay/sandbox-runtime'
import { publicTurnTools, runPublicProgram } from '@/server/agents/public-code'
import { createHarnessToolApprovals } from './tool-approvals'
import { createHarnessTools } from './tools'

vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ check: vi.fn(), runtime: vi.fn() }))
vi.mock('@/server/bootstrap', () => ({ getOverlayServerContext: () => ({ rateLimiter: { check: mocks.check } }) }))
vi.mock('@/server/agents/managed-sandbox-runtime', () => ({ managedSandboxRuntimeFromEnv: mocks.runtime }))

const context = {
  paid: true, actorUserId: 'person', workspaceId: 'space', grant: { agentId: 'agent' },
  latestUserText: '/public-code Find public data', computerApprovalContext: 'work', directRequestAt: 123,
}
const input = { language: 'python' as const, source: 'print(42)' }
const tools = { web_fetch: {}, read_file: {} } as never
const remove = vi.fn()
const writeFiles = vi.fn()
const wait = vi.fn()
const create = vi.fn()
const runtime = { provider: 'box', create } as unknown as SandboxRuntime
const definition = () => publicTurnTools(context, tools, false, false).run_public_code!
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('OVERLAY_PUBLIC_CODE_GRANTS', 'space:person:agent')
  mocks.check.mockResolvedValue({ allowed: true })
  mocks.runtime.mockReturnValue(runtime)
  create.mockResolvedValue({ delete: remove, writeFiles, runCommand: async () => ({ wait }) })
  wait.mockResolvedValue({ stdout: '42', exitCode: 0 })
})
afterEach(() => { vi.unstubAllEnvs() })

test('only explicitly enrolled direct public tasks have the tool, separate from workspace tools', () => {
  expect(Object.keys(publicTurnTools(context, tools, false, false))).toEqual(['run_public_code'])
  for (const change of [
    { paid: false }, { latestUserText: 'read a file' }, { workspaceId: 'other' }, { actorUserId: 'other' },
    { grant: { agentId: 'other' } }, { computerApprovalContext: 'automation' },
    { includedItemIds: ['file'] }, { work: { computer: { kind: 'mac' } } },
  ]) expect(publicTurnTools({ ...context, ...change }, tools, false, false)).toBe(tools)
  expect(publicTurnTools(context, {}, false, false)).toEqual({})
  expect(publicTurnTools(context, tools, true, false)).toBe(tools)
  expect(publicTurnTools(context, tools, false, true)).toBe(tools)
  vi.stubEnv('OVERLAY_PUBLIC_CODE_GRANTS', '')
  expect(publicTurnTools(context, tools, false, false)).toBe(tools)
})

test('approval binds the exact program and cannot be reused', async () => {
  const toolName = 'run_public_code'
  const toolCallId = 'call'
  const ledger = createHarnessToolApprovals()
  const publicTool = definition()
  const harness = createHarnessTools([{ name: toolName, needsApproval: true, inputSchema: { type: 'object' } }], {
    needsApproval: async () => publicTool.needsApproval === true,
    execute: async (call, approved) => publicTool.execute!(call.input as never, { toolCallId, harnessApproved: approved } as never),
  })[toolName]!
  const run = (value: typeof input) => harness.execute!(value as never,
    { toolCallId, harnessApproved: ledger.consume(toolName, toolCallId, value) } as never)
  const approve = () => ledger.record([{ approvalId: 'review', toolName, toolCallId, input }], [{ approvalId: 'review', approved: true }])
  expect(publicTool.needsApproval).toBe(true)
  expect(await run(input)).toMatchObject({ success: false })
  approve()
  expect(await run({ ...input, source: 'print(43)' })).toMatchObject({ success: false })
  expect(create).not.toHaveBeenCalled()
  approve()
  expect(await run(input)).toMatchObject({ success: true, output: '42' })
  expect(await run(input)).toMatchObject({ success: false })
  expect(create).toHaveBeenCalledTimes(1)
  expect(create.mock.calls[0][0]).toMatchObject({ persistent: false, networkPolicy: { mode: 'allow_all' }, hardTimeoutMs: 90_000 })
  for (const key of ['environment', 'credentials', 'snapshotId', 'ports']) expect(create.mock.calls[0][0]).not.toHaveProperty(key)
  expect(remove).toHaveBeenCalledTimes(1)
})

test('a revoked grant, indirect request or exhausted quota prevents allocation', async () => {
  const active = definition()
  const options = { toolCallId: 'call', harnessApproved: true } as never
  const indirect = publicTurnTools({ ...context, directRequestAt: undefined }, tools, false, false)
  expect(await indirect.run_public_code!.execute!(input as never, options)).toMatchObject({ success: false })
  mocks.check.mockResolvedValue({ allowed: false })
  expect(await active.execute!(input as never, options)).toMatchObject({ success: false })
  vi.stubEnv('OVERLAY_PUBLIC_CODE_GRANTS', '')
  expect(await active.execute!(input as never, options)).toMatchObject({ success: false })
  expect(mocks.check).toHaveBeenCalledTimes(1)
  expect(create).not.toHaveBeenCalled()
})

test('invalid, oversized and pre-cancelled programs allocate nothing', async () => {
  for (const source of [' ', 'é'.repeat(9000)]) expect((await runPublicProgram(runtime, { ...input, source })).success).toBe(false)
  await runPublicProgram(runtime, input, AbortSignal.abort())
  expect(create).not.toHaveBeenCalled()
})

test('failure paths clean up and do not return provider diagnostics', async () => {
  writeFiles.mockRejectedValueOnce(new Error('secret'))
  expect(JSON.stringify(await runPublicProgram(runtime, input))).not.toContain('secret')
  wait.mockResolvedValueOnce({ stdout: 'a'.repeat(17000), exitCode: 0 })
  expect(await runPublicProgram(runtime, input)).toMatchObject({ success: false, truncated: true })
  wait.mockResolvedValueOnce({ stdout: '', exitCode: 124 })
  expect(await runPublicProgram(runtime, input)).toMatchObject({ success: false, error: 'Public program timed out.' })
  remove.mockRejectedValueOnce(new Error('secret'))
  expect(await runPublicProgram(runtime, input)).toMatchObject({ success: false, error: expect.stringMatching(/deletion/) })
  expect(remove).toHaveBeenCalledTimes(4)
})

test('an allocation that fails readiness gets deleted without waking it', async () => {
  const reconnect = vi.fn().mockResolvedValue({ delete: remove })
  create.mockImplementationOnce(async request => {
    await request.onAllocated('partial')
    throw new Error('provider failed')
  })
  expect((await runPublicProgram({ ...runtime, reconnect }, input)).success).toBe(false)
  expect(reconnect).toHaveBeenCalledWith('partial', { resume: false })
  expect(remove).toHaveBeenCalledTimes(1)
})

test('cancellation after upload prevents execution and deletes once', async () => {
  const controller = new AbortController()
  writeFiles.mockImplementationOnce(async () => controller.abort())
  expect(await runPublicProgram(runtime, input, controller.signal)).toMatchObject({ success: false, error: 'Code run cancelled.' })
  expect(wait).not.toHaveBeenCalled()
  expect(remove).toHaveBeenCalledTimes(1)
})
