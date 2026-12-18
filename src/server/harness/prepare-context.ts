import { latestUserMessageMatchesGoal } from './goal-in-prompt'
import type { HarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import { compactHarnessPrompt, estimateContextTokens, newestHarnessHistory } from '@/server/chat/context-compaction-core'
import { buildHarnessStepInstructions, buildHarnessStepStateMessage } from './context'
import { harnessStateMessage, withoutHarnessStateMessages } from './prompt-cache'
import { estimateHarnessPromptTokens } from './artifact-context'
import type { HarnessExecutionPorts } from './ports'
import { DEFAULT_MAX_OUTPUT_TOKENS } from './model-port-types'
import { HarnessYield } from './model-recovery'
import { fitHarnessSummary } from '@/server/chat/context-compaction-core'

/**
 * Context window assumed for a model the catalog does not describe (bring-your-own
 * keys, subscriptions). Generous on purpose: the provider rejects a real overflow,
 * and compaction still runs once the prompt approaches this size.
 */
export const UNKNOWN_MODEL_CONTEXT_WINDOW = 200_000

/**
 * Output limits for one harness model call.
 *
 * Compaction keeps the prompt inside the working context and reserves up to a
 * quarter of it for output. By default the working context is the model's whole
 * context window, so the reserve is the output room. A smaller working context
 * (tests, the Preview QA hook) leaves everything between it and the model window
 * free for output.
 */
export function harnessOutputLimits(
  requested: number | undefined,
  modelMaxOutput: number | null,
  workingContextTokens: number,
  modelContextWindow: number,
): { maxOutputTokens: number; compactionOutputReserve: number } {
  const allowed = Math.min(requested ?? DEFAULT_MAX_OUTPUT_TOKENS, modelMaxOutput ?? DEFAULT_MAX_OUTPUT_TOKENS)
  const reserve = Math.max(1, Math.floor(workingContextTokens / 4))
  const headroom = Math.max(reserve, modelContextWindow - workingContextTokens)
  return { maxOutputTokens: Math.min(allowed, headroom), compactionOutputReserve: Math.min(allowed, reserve) }
}

/** The summary cut to its target (models often run a little long), or an error when nothing usable is left. */
export function usableSummary(text: string, prompt: string, targetSummaryTokens: number): string {
  const summary = fitHarnessSummary(text, targetSummaryTokens)
  if (summary.trim().length < 200 || estimateContextTokens(summary) >= estimateContextTokens(prompt)
    || /^\s*(user|response) safety\s*:/im.test(summary)) {
    throw new Error('Context summarization did not produce a usable summary; the full history was preserved.')
  }
  return summary
}

export function resumableCompactionCycle(cycle: HarnessSnapshot['compaction']) {
  return cycle && (cycle.status === 'interrupted' || cycle.status === 'awaiting_reconciliation') ? cycle : undefined
}

type Request = Parameters<HarnessExecutionPorts['prepareModel']>[0]

export async function prepareHarnessContext(
  request: Request,
  limits: { contextWindow: number; modelContextWindow: number; maxOutputTokens: number | null },
  ports: Pick<HarnessExecutionPorts, 'read' | 'apply'>,
  artifacts: (messages: Request['messages']) => Promise<Request['messages']>,
  summarize: (args: { prompt: string; targetSummaryTokens: number }) => Promise<string>,
) {
  const { contextWindow, modelContextWindow } = limits
  const { maxOutputTokens, compactionOutputReserve } = harnessOutputLimits(
    request.settings.maxOutputTokens, limits.maxOutputTokens, contextWindow, modelContextWindow)
  let state = request.state
  // The SDK carries the previous step's state message forward; only the newest belongs in the prompt.
  const conversation = withoutHarnessStateMessages(request.messages)
  const promptMessages = await artifacts(conversation)
  const fixedState: HarnessSnapshot = { ...state, workingSummary: '' }
  const fixedOverheadTokens = estimateContextTokens(buildHarnessStepInstructions(fixedState, request.instructionContext))
    + estimateContextTokens(request.toolDefinitions)
  const resumableCycle = resumableCompactionCycle(state.compaction)
  const compacted = await compactHarnessPrompt({
    messages: promptMessages,
    contextWindow,
    outputReserveTokens: compactionOutputReserve,
    fixedOverheadTokens,
    previousSummary: state.workingSummary,
    estimatePromptTokens: estimateHarnessPromptTokens,
    generateSummaryText: summarize,
  })
  let messages = compacted.messages
  let responseMaxOutputTokens = maxOutputTokens
  if (compacted.summaryFailed || !compacted.fitsBudget) {
    state = await ports.read()
    if (state.compaction?.status === 'awaiting_reconciliation'
      || state.modelReservation?.id.startsWith('summary:')) throw new HarnessYield()
    const fallbackInstructions = buildHarnessStepInstructions(state, request.instructionContext)
    const fallbackMessages = promptMessages.filter(message => message.role !== 'system')
    const fallbackMaxOutputTokens = Math.min(request.settings.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      limits.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS, Math.max(1, Math.floor(modelContextWindow / 4)))
    const fallbackFixedOverheadTokens = estimateContextTokens(fallbackInstructions)
      + estimateContextTokens(request.toolDefinitions)
    const fallbackMessageTokens = estimateHarnessPromptTokens(fallbackMessages)
    const fallbackBudget = modelContextWindow - fallbackFixedOverheadTokens - fallbackMaxOutputTokens
    const fitsFullHistory = fallbackMessageTokens <= fallbackBudget
    // When no summary can be made and everything no longer fits, keep the request and the newest steps that fit.
    // Older steps stay in the working summary and the run's stored tool results, so the run carries on instead of
    // stopping to ask the person to continue.
    const newest = state.modelReservation || fitsFullHistory ? null : newestHarnessHistory(
      fallbackMessages, fallbackBudget, estimateHarnessPromptTokens,
      dropped => ({
        role: 'user' as const,
        content: [{ type: 'text' as const, text: `[${dropped} earlier messages of this reply were left out to fit the context window. The working summary and stored tool results cover them; re-read a stored result if you need its detail.]` }],
      }) as (typeof fallbackMessages)[number],
    )
    if (state.modelReservation || (!fitsFullHistory && !newest)) {
      if (state.status === 'running') {
        await ports.apply(`compaction-unavailable:${request.receiptId}`, {
          type: 'block',
          blocker: {
            kind: 'stuck',
            question: state.modelReservation
              ? 'Compaction is awaiting provider settlement. Full history is preserved.'
              : 'The full history exceeds the provider context window; no safe compacted continuation is available.',
          },
        })
      }
      throw new HarnessYield()
    }
    if (resumableCycle && resumableCycle.retryCount >= 1) {
      // Close the spent cycle so the next step tries a fresh summary instead of failing the same way forever.
      await ports.apply(`compaction-abandon:${resumableCycle.cycleId}`, {
        type: 'set_compaction',
        compaction: {
          cycleId: resumableCycle.cycleId, attemptId: resumableCycle.attemptId, status: 'completed',
          retryCount: resumableCycle.retryCount, updatedAt: Date.now(),
        },
      })
    }
    // eslint-disable-next-line no-console
    console.warn(newest
      ? '[harness] compaction failed; continuing with the newest history that fits'
      : '[harness] compaction failed; continuing with uncompacted history within the model context window')
    messages = newest ?? fallbackMessages
    responseMaxOutputTokens = fallbackMaxOutputTokens
  } else if (compacted.didCompact) {
    state = await ports.apply(`compact:${request.receiptId}`, {
      type: 'checkpoint', summary: compacted.summary, purpose: 'compaction',
    })
  }
  // Otherwise nothing was written since the boundary read: no summary, no checkpoint.
  // Keep the cached prefix stable: fixed instructions in the system prompt,
  // the working state as one trailing message (see prompt-cache.ts).
  const instructions = request.instructionContext.instructions
  const goalInPrompt = latestUserMessageMatchesGoal(messages, state.goal)
  messages = [...messages, harnessStateMessage(buildHarnessStepStateMessage(state, request.instructionContext, goalInPrompt))]
  return { messages, instructions, responseMaxOutputTokens }
}
