import { beforeEach, expect, test, vi } from 'vitest'
import { FOLLOW_UP_PART } from '@layernorm/overlay-agent-bridge-protocol/reply-suggestions'
import { needsComposerFollowUp } from './composer-follow-up-eligibility'
import { addComposerFollowUp } from './composer-follow-up'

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

const access = { actorUserId: 'viewer', workspaceId: 'workspace', conversationId: 'chat', agentRunId: 'run' }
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
  expect(await addComposerFollowUp(withSuggestion, access)).toBe(withSuggestion)
  expect(authorize).not.toHaveBeenCalled()

  authorize.mockResolvedValue(null)
  const parts = [answer]
  expect(await addComposerFollowUp(parts, access)).toBe(parts)
  expect(generate).not.toHaveBeenCalled()
  expect(charge).not.toHaveBeenCalled()
})

test('a later tool or step prevents earlier progress text from becoming the fallback prompt', async () => {
  for (const type of ['tool-invocation', 'step-start', 'data-native-agent-error']) {
    const parts = [answer, { type }]
    expect(await addComposerFollowUp(parts, access)).toBe(parts)
  }
  expect(authorize).not.toHaveBeenCalled()
})

test('sends a bounded answer excerpt only and meters the chosen model under the turn operation', async () => {
  const text = `Older text ${'x'.repeat(3000)} ${answer.text}`
  const parts = [{ type: 'tool-invocation', toolInvocation: { output: 'Excluded tool result' } }, { ...answer, text }]
  expect(await addComposerFollowUp(parts, access, 'agent:one')).toEqual([...parts, suggestion])

  const [request, limit] = generate.mock.calls[0]!
  expect(request).toEqual({ scope: access, modelId: 'alibaba/qwen3.8-flash', billingProgrammaticSubjectId: 'agent:one' })
  expect(authorize).toHaveBeenCalledWith(request, 'chat.composer-follow-up:run', {
    privateConversationOnly: true, allowAutoTopUp: false,
  })
  expect(JSON.parse(limit.prompt)).toEqual({ assistantReply: text.slice(-2400) })
  expect(limit).toMatchObject({ requiresZeroDataRetention: true, maxOutputTokens: 192, signal: expect.any(AbortSignal) })
  expect(charge).toHaveBeenCalledWith(request, 'chat.composer-follow-up:run', usage)
})

test('provider failure, billing failure and invalid suggestions leave the reply usable', async () => {
  const parts = [answer]
  generate.mockRejectedValueOnce(new Error('Model timed out'))
  expect(await addComposerFollowUp(parts, access)).toBe(parts)
  expect(charge).not.toHaveBeenCalled()
  generate.mockResolvedValueOnce({ text: '[]', finished: true, usage })
  expect(await addComposerFollowUp(parts, access)).toBe(parts)
  expect(charge).toHaveBeenCalledTimes(1)
  charge.mockRejectedValueOnce(new Error('Usage could not be metered'))
  expect(await addComposerFollowUp(parts, access)).toBe(parts)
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
