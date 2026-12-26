import { beforeEach, expect, test, vi } from 'vitest'
import { FOLLOW_UP_PART } from '@layernorm/overlay-agent-bridge-protocol/reply-suggestions'
import { needsComposerFollowUp } from './composer-follow-up-eligibility'
import { prepareComposerFollowUp } from './composer-follow-up'
import { chargeComposerFollowUp, generateComposerFollowUp } from './composer-follow-up-step'

const { authorize, generate, charge } = vi.hoisted(() => ({
  authorize: vi.fn(),
  generate: vi.fn(),
  charge: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/server/observability/logger', () => ({ logger: { warn: vi.fn() } }))
vi.mock('@/server/ai/background-text', () => ({
  authorizeBackground: authorize,
  generateBackground: generate,
  chargeBackground: charge,
}))

vi.mock('./ConvexHarnessRepository', () => ({
  ConvexHarnessRepository: class {
    async get() {
      return { status: 'completed', policy: access, workflowRunId: 'workflow', runId: 'harness' }
    }
  },
}))
vi.mock('@/server/conversations/ActConversationRepository', () => ({ asConversationId: String }))
vi.mock('@/server/bootstrap', () => ({
  getOverlayServerContext: () => ({
    appData: { repositories: { conversations: {
      getLatestAgentRun: async () => ({
        id: 'run', userId: 'viewer', conversationId: 'chat', harnessRunId: 'harness', workflowRunId: 'workflow', status: 'running',
      }),
    } } },
  }),
}))

const scope = { actorUserId: 'viewer', workspaceId: 'workspace', conversationId: 'chat', agentRunId: 'run' }
const access = {
  ...scope, workflowRunId: 'workflow', runId: 'harness', principalId: 'principal', authentication: { type: 'session' as const },
}
const answer = { type: 'text', text: 'The two bids differ on maintenance costs.' }
const usage = { inputTokens: 100, outputTokens: 22 }
const suggestion = { type: FOLLOW_UP_PART, text: '["Compare the yearly maintenance costs."]' }

beforeEach(() => {
  vi.resetAllMocks()
  authorize.mockResolvedValue({ requiresZeroDataRetention: true })
  generate.mockResolvedValue({ text: suggestion.text, finished: true, usage })
})

test('keeps an existing suggestion and skips inference when permission or budget is denied', async () => {
  const withSuggestion = [answer, suggestion]
  expect(await prepareComposerFollowUp(access, withSuggestion)).toBe(withSuggestion)
  expect(authorize).not.toHaveBeenCalled()

  authorize.mockResolvedValue(null)
  const parts = [answer]
  expect(await prepareComposerFollowUp(access, parts)).toBe(parts)
  expect(generate).not.toHaveBeenCalled()
  expect(charge).not.toHaveBeenCalled()
})

test('a later tool or step prevents earlier progress text from becoming the fallback prompt', async () => {
  for (const type of ['tool-invocation', 'step-start', 'data-native-agent-error']) {
    const parts = [answer, { type }]
    expect(await prepareComposerFollowUp(access, parts)).toBe(parts)
  }
  expect(authorize).not.toHaveBeenCalled()
})

test('sends a bounded answer excerpt only and meters the chosen model under the turn operation', async () => {
  const text = `Older text ${'x'.repeat(3000)} ${answer.text}`
  const parts = [{ type: 'tool-invocation', toolInvocation: { output: 'Excluded tool result' } }, { ...answer, text }]
  expect(await prepareComposerFollowUp(access, parts, 'agent:one')).toEqual([...parts, suggestion])

  const [request, limit] = generate.mock.calls[0]!
  expect(request).toEqual({ scope, modelId: 'alibaba/qwen3.8-flash', billingProgrammaticSubjectId: 'agent:one' })
  expect(authorize).toHaveBeenCalledWith(request, 'chat.composer-follow-up:run', {
    privateConversationOnly: true, allowAutoTopUp: false,
  })
  expect(JSON.parse(limit.prompt)).toEqual({ assistantReply: text.slice(-2400) })
  expect(limit).toMatchObject({ requiresZeroDataRetention: true, maxOutputTokens: 192, signal: expect.any(AbortSignal) })
  expect(charge).toHaveBeenCalledWith(request, 'chat.composer-follow-up:run', usage)
})

test('provider failure and invalid suggestions leave the reply usable', async () => {
  const parts = [answer]
  generate.mockRejectedValueOnce(new Error('Model timed out'))
  expect(await prepareComposerFollowUp(access, parts)).toBe(parts)
  expect(charge).not.toHaveBeenCalled()
  generate.mockResolvedValueOnce({ text: '[]', finished: true, usage })
  expect(await prepareComposerFollowUp(access, parts)).toBe(parts)
  expect(charge).toHaveBeenCalledTimes(1)
})

test('retries only the checkpointed charge with the same payer, usage and operation', async () => {
  const generated = await generateComposerFollowUp(access, [answer], 'agent:one')
  if (!generated) throw new Error('Expected a generated suggestion')
  const { text, receipt } = generated
  expect(text).toBe(suggestion.text)
  expect(generateComposerFollowUp.maxRetries).toBe(0)
  expect(chargeComposerFollowUp.maxRetries).toBeGreaterThan(0)
  expect(charge).not.toHaveBeenCalled()
  charge.mockRejectedValueOnce(new Error('Usage could not be metered'))
  await expect(chargeComposerFollowUp(receipt)).rejects.toThrow('Usage could not be metered')
  await chargeComposerFollowUp(structuredClone(receipt))
  expect(charge).toHaveBeenCalledTimes(2)
  expect(charge.mock.calls[1]).toEqual(charge.mock.calls[0])
  expect(charge).toHaveBeenCalledWith({ scope, modelId: 'alibaba/qwen3.8-flash', billingProgrammaticSubjectId: 'agent:one' },
    'chat.composer-follow-up:run', usage)
  expect(generate).toHaveBeenCalledTimes(1)
  expect(authorize).toHaveBeenCalledTimes(1)
})

test('an unfinished generation is billed without saving partial output', async () => {
  generate.mockResolvedValueOnce({ finished: false, text: 'partial output', usage })
  const generated = await generateComposerFollowUp(access, [answer])
  expect(generated?.text).toBeNull()
  expect(generated?.receipt.usage).toEqual(usage)
})

test('only private interactive turns with a completed answer need a fallback', () => {
  const turn = { interactive: true, modelId: 'hosted', status: 'completed' }
  const delivery = { parts: [answer] }
  expect(needsComposerFollowUp(turn, delivery)).toBe(true)
  for (const override of [{ interactive: undefined }, { sharedRoom: true }, { status: 'failed' }, { modelId: 'byok/key/model' }]) {
    expect(needsComposerFollowUp({ ...turn, ...override }, delivery)).toBe(false)
  }
  expect(needsComposerFollowUp(turn, { ...delivery, routedModelId: 'byok/key/model' })).toBe(false)
  expect(needsComposerFollowUp(turn, { parts: [answer, suggestion] })).toBe(false)
  expect(needsComposerFollowUp(turn, { parts: [] })).toBe(false)
})
