import { beforeEach, expect, test, vi } from 'vitest'
import * as state from '@overlay/agent-runtime/harness-state'
import type { HarnessOperation } from '@overlay/agent-runtime/harness-store'
import { createHarnessCompactionPort } from './compaction-port'
import { HarnessYield } from './model-recovery'

const mocks = vi.hoisted(() => ({
  read: vi.fn(), apply: vi.fn(), retrying: vi.fn(), sleep: vi.fn(async () => undefined),
  stream: vi.fn<(callbacks: { onStepEnd: (step: unknown) => Promise<void> }) => Promise<unknown>>(),
}))
vi.mock('server-only', () => ({}))
vi.mock('./state-steps', () => ({ readHarnessState: mocks.read, applyHarnessOperation: mocks.apply }))
vi.mock('./model-preparation', () => ({ readHarnessModelLimits: async () => ({ contextWindow: 32_000, maxOutputTokens: 2_000 }) }))
vi.mock('./harness-alerts', () => ({ reportHarnessRetrying: mocks.retrying }))
vi.mock('workflow', () => ({ FatalError: class extends Error {}, sleep: mocks.sleep }))
vi.mock('@ai-sdk/workflow', () => ({
  // Like the real SDK, errors thrown by onStepEnd never reach the caller.
  WorkflowAgent: class {
    constructor(private readonly options: { onStepEnd: (step: unknown) => Promise<void> }) {}
    stream = () => mocks.stream({ onStepEnd: async step => { await Promise.allSettled([this.options.onStepEnd(step)]) } })
  },
}))

const reference = { actorUserId: 'user', runId: 'run', workflowRunId: 'workflow', executionGeneration: 0 }
const receiptId = 'summary:model:3:0'
const summary = 'The earlier work read the records and compared each one. '.repeat(6)
const finishedStep = { text: summary, finishReason: 'stop' }
let current: state.HarnessSnapshot

/** Every read and write goes through the real state rules. */
function applyForReal(operation: HarnessOperation) {
  const now = Date.now()
  switch (operation.type) {
    case 'reserve_model': return state.reserveHarnessModel(current, operation.id, operation.maxCostMicros, now)
    case 'set_compaction': return state.setHarnessCompaction(current, operation.compaction, now)
    case 'record_receipt': return state.recordHarnessReceipt(current, operation.receipt, now)
    case 'block': return state.blockHarness(current, operation.blocker, now)
    default: throw new Error(`Unexpected operation: ${operation.type}`)
  }
}

function send(billingReservationId: string | null = null) {
  current = state.bindHarnessModelDispatch(current, current.modelReservation!.id, { modelId: 'provider/model', billingReservationId }, Date.now())
}

const receipt = (id: string): state.HarnessReceipt => ({
  id, modelId: 'provider/model', provider: 'provider', inputTokens: 900, outputTokens: 80, reasoningTokens: 0,
  cacheReadTokens: 0, cacheWriteTokens: 0, contextWindow: 32_000, costMicros: 25, costSource: 'catalog',
})

const settle = vi.fn<(step: unknown, id: string) => Promise<void>>()
const summarize = () => createHarnessCompactionPort({
  reference, settle, getCurrentModelId: () => 'provider/model',
  prepare: async () => ({ model: {} as never, options: { prompt: [] }, contextWindow: 32_000 }),
}).summarize('Old history. '.repeat(4_000), 1_000, receiptId)

beforeEach(() => {
  vi.resetAllMocks()
  mocks.sleep.mockResolvedValue(undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  current = state.claimHarnessExecution(state.createHarnessSnapshot({ runId: 'run', goal: 'Read the records', constraints: [], policy: {
    actorUserId: 'user', workspaceId: 'workspace', allowedToolIds: [], requiresPlan: false, deadlineAt: Date.now() + 60 * 60_000,
    executionPolicyVersion: 2, spendingMode: 'workspace', maxCostMicros: 0,
  } }, Date.now()), 'workflow', Date.now())
  mocks.read.mockImplementation(async () => current)
  mocks.apply.mockImplementation(async (_reference, _id, operation: HarnessOperation) => { current = applyForReal(operation); return current })
  settle.mockImplementation(async (_step, id) => { current = state.recordHarnessReceipt(current, receipt(id), Date.now()) })
})

test('a summary cut off after it was sent is retried instead of leaving the run stuck', async () => {
  mocks.stream
    .mockImplementationOnce(async () => { send(); throw new Error('terminated') })
    .mockImplementationOnce(async ({ onStepEnd }) => { send(); await onStepEnd(finishedStep); return { steps: [finishedStep] } })
  await expect(summarize()).resolves.toBe(summary)
  expect(current).toMatchObject({ status: 'running', modelReservation: undefined, compaction: { status: 'completed', retryCount: 1 } })
  expect(current.usage).toMatchObject({ inputTokens: 900, costMicros: 25 })
})

test('two cut-off summaries close both calls, so the run can use its full history', async () => {
  mocks.stream.mockImplementation(async () => { send(); throw new Error('terminated') })
  const error = await summarize().catch((cause: unknown) => cause)
  expect(error).toBeInstanceOf(Error)
  expect(error).not.toBeInstanceOf(HarnessYield)
  expect(mocks.stream).toHaveBeenCalledTimes(2)
  expect(current).toMatchObject({ status: 'running', modelReservation: undefined, compaction: { status: 'interrupted' } })
})

test('a finished summary keeps its usage when saving it fails at first', async () => {
  mocks.stream.mockImplementation(async ({ onStepEnd }) => { send(); await onStepEnd(finishedStep); return { steps: [finishedStep] } })
  settle.mockRejectedValueOnce(new Error('Billing is unavailable.')).mockRejectedValueOnce(new Error('Billing is unavailable.'))
  await expect(summarize()).resolves.toBe(summary)
  expect(mocks.stream).toHaveBeenCalledOnce()
  expect(current.usage).toMatchObject({ inputTokens: 900, outputTokens: 80, costMicros: 25 })
  expect(current.compaction?.status).toBe('completed')
})

test('a summary that fails after reporting usage saves that usage, never zero', async () => {
  mocks.stream.mockImplementation(async ({ onStepEnd }) => { send(); await onStepEnd(finishedStep); throw new Error('terminated') })
  settle.mockRejectedValueOnce(new Error('Billing is unavailable.'))
  await expect(summarize()).rejects.toThrow()
  expect(current.modelReservation).toBeUndefined()
  expect(current.usage).toMatchObject({ inputTokens: 1_800, costMicros: 50 })
})

test('a call that reported usage is never closed as zero, even if it stays open after a save', async () => {
  settle.mockResolvedValue(undefined)
  mocks.stream.mockImplementation(async ({ onStepEnd }) => { send(); await onStepEnd(finishedStep); throw new Error('terminated') })
  await expect(summarize()).rejects.toBeInstanceOf(HarnessYield)
  expect(current.modelReservation?.id).toBe(receiptId)
  expect(current.latestReceipt).toBeUndefined()
})

test('a summary with a real billing hold is never closed automatically', async () => {
  mocks.stream.mockImplementation(async () => { send('billing-hold'); throw new Error('terminated') })
  await expect(summarize()).rejects.toBeInstanceOf(HarnessYield)
  expect(current.modelReservation).toMatchObject({ id: receiptId, dispatch: { billingReservationId: 'billing-hold' } })
  expect(current.usage.inputTokens).toBe(0)
  expect(mocks.stream).toHaveBeenCalledOnce()
})
