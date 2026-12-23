import { prepareHarnessContext, resumableCompactionCycle, UNKNOWN_MODEL_CONTEXT_WINDOW } from './prepare-context'
export { harnessOutputLimits, UNKNOWN_MODEL_CONTEXT_WINDOW } from './prepare-context'
import { publicHarnessStepPersistence, writeSettledHarnessTranscriptStep } from './harness-transcript'
import type { LanguageModelV4CallOptions } from '@ai-sdk/provider'
import { FatalError } from 'workflow'
import type { HarnessDiagnosticCode } from '@overlay/agent-runtime/harness-diagnostic'
import { isKimiK3ModelId } from '@/shared/ai/gateway/model-types'
import { prepareHarnessArtifactPrompt } from './artifact-prompt'
import { createHarnessCompactionPort } from './compaction-port'
import { captureHarnessModelUsage } from './model-usage'
import type { HarnessExecutionPorts, HarnessModelSettings } from './ports'
import { type HarnessModelPurpose, type PreparedHarnessModel } from './model-port-types'
import { readHarnessModelLimits } from './model-preparation'
import { settleHarnessModelUsage } from './settle-model-step'
import { applyHarnessOperation, readHarnessState, type HarnessExecutionReference } from './state-steps'
import { recordPublicStreamMetric } from './public-stream-metrics'
import { harnessDiagnosticForFailure } from './harness-diagnostics'
import { canCloseInterruptedCall, closeInterruptedCall } from './interrupted-call'

export type { HarnessModelPurpose, PreparedHarnessModel } from './model-port-types'
import { waitForHarnessModelRecovery } from './model-recovery'
import { reportHarnessRetrying } from './harness-alerts'
import { markCorrectedAnswer } from '@/shared/chat/step-text-join'
import { transcriptPartIdentity } from '@/shared/chat/transcript-part-identity'

type ModelStep = Parameters<HarnessExecutionPorts['recordModelStep']>[0]

/** Every this many consecutive failures of one call, an alert says the run keeps retrying. It is never a limit. */
export const MODEL_RETRY_ALERT_EVERY = 5
// Only transient causes are retried, and they are retried until the call succeeds (with the backoff in
// `nextModelRecovery`): a dropped connection or an outage never ends a run. Account, request, content-filter,
// authorization, deadline and funding failures would repeat, so they end the run with their real cause.
const RETRYABLE_INTERRUPTIONS = new Set<HarnessDiagnosticCode>([
  'MODEL_OUTCOME_UNKNOWN', 'PROVIDER_TIMEOUT', 'PROVIDER_RATE_LIMIT', 'PROVIDER_UNAVAILABLE',
])
const INTERNAL_FAULT_CAUSES = new Set<HarnessDiagnosticCode>(['INTERNAL_ERROR', 'TOOL_OUTCOME_UNKNOWN', 'BACKEND_UNAVAILABLE'])

function recordPreparationMetricIfEligible(
  reference: HarnessExecutionReference,
  publicStreamVersion: number | undefined,
  receiptId: string,
  modelId: string,
): void {
  if (publicStreamVersion !== 1) return
  recordPublicStreamMetric({
    event: 'preparation_complete',
    runId: reference.runId,
    generation: reference.executionGeneration ?? 0,
    receiptId,
    modelId,
  })
}

/** Below this many visible tokens, a capped call is treated as having written nothing. */
const THINKING_ONLY_VISIBLE_TOKENS = 64

type ReasoningSetting = NonNullable<HarnessModelSettings['reasoning']>

/**
 * Reasoning for the next response call.
 *
 * Thinking is not carried into the next call, so a call that hit its output limit
 * with nothing but thinking would make every continuation think from scratch and
 * write nothing. When the previous response receipt shows that, the continuation
 * runs with thinking off so it writes the answer.
 */
export function harnessReasoningSetting(
  modelId: string,
  requested: ReasoningSetting | undefined,
  truncatedResponse: boolean,
  previousReceipt: { id: string; outputTokens: number; reasoningTokens: number } | undefined,
): ReasoningSetting | undefined {
  if (truncatedResponse && previousReceipt?.id.startsWith('model:') && previousReceipt.reasoningTokens > 0
    && previousReceipt.outputTokens - previousReceipt.reasoningTokens < THINKING_ONLY_VISIBLE_TOKENS) return 'none'
  return isKimiK3ModelId(modelId) && requested !== undefined ? 'xhigh' : requested
}

/**
 * Writes compaction summaries for one model step. A cycle that was interrupted (or awaits reconciliation) is retried
 * once under its own id; a cycle that already used its retry is not tried again, and the newest-history fallback keeps
 * the run going.
 */
function summaryGenerator(
  compaction: ReturnType<typeof createHarnessCompactionPort>,
  resumable: ReturnType<typeof resumableCompactionCycle>,
  receiptId: string,
) {
  let resumeUsed = false
  let summaryIndex = 0
  return ({ prompt, targetSummaryTokens }: { prompt: Parameters<typeof compaction.summarize>[0]; targetSummaryTokens: number }) => {
    if (resumable && !resumeUsed) {
      resumeUsed = true
      if (resumable.retryCount >= 1) throw new Error('The compaction retry budget is exhausted.')
      return compaction.summarize(prompt, targetSummaryTokens, `${resumable.cycleId}:retry:${resumable.retryCount + 1}`)
    }
    return compaction.summarize(prompt, targetSummaryTokens, `summary:${receiptId}:${summaryIndex++}`)
  }
}

export function createHarnessModelPorts(input: {
  reference: HarnessExecutionReference
  modelId: string
  prepare: (request: {
    modelId: string
    receiptId: string
    purpose: HarnessModelPurpose
    publicStreamVersion?: 1
    /** This response call continues text the previous call stopped at its output cap. */
    continuesPrevious?: boolean
    options: LanguageModelV4CallOptions
  }) => Promise<PreparedHarnessModel>
  contextBudgetTokens?: number
}): Pick<HarnessExecutionPorts, 'prepareModel' | 'recordModelStep' | 'recoverModelFailure'> {
  const preparedCalls = new Map<string, PreparedHarnessModel>()
  const publicProgressReceipts = new Map<string, boolean>()
  const { reference, prepare } = input
  let activeToolNames = new Set<string>()
  // Whether the last call with public output stopped at its output cap. Unknown until
  // this segment records a step; a handed-off segment starts from the runner's flag.
  let lastOutputCutOff: boolean | undefined
  const continuationFields = (truncatedResponse: boolean) =>
    (lastOutputCutOff ?? truncatedResponse) ? { continuesPrevious: true } : {}
  // Catalog limits are fixed for a model, so read them once per run.
  const limitsByModel = new Map<string, Awaited<ReturnType<typeof readHarnessModelLimits>>>()
  async function modelLimits(modelId: string) {
    let limits = limitsByModel.get(modelId)
    if (!limits) limitsByModel.set(modelId, limits = await readHarnessModelLimits(modelId))
    return limits
  }
  if (input.contextBudgetTokens !== undefined
    && (!Number.isSafeInteger(input.contextBudgetTokens) || input.contextBudgetTokens < 1_024)) {
    throw new Error('Invalid harness working-context budget.')
  }

  async function settle(step: ModelStep, receiptId: string, prepared: PreparedHarnessModel) {
    await settleHarnessModelUsage({
      reference, receiptId, contextWindow: prepared.contextWindow,
      observation: captureHarnessModelUsage(step, prepared.model.modelId),
    })
  }

  const compaction = createHarnessCompactionPort({
    reference,
    prepare,
    settle,
    getCurrentModelId: () => input.modelId,
  })

  return {
    recoverModelFailure: async (receiptId, error, options) => {
      let state = await readHarnessState(reference)
      // The call threw before the provider reported usage: after it was sent, or
      // before it was sent at all (a dropped connection while claiming it). No
      // billing hold exists (billingReservationId is always null), so settle it as a
      // failed zero-usage receipt. That closes the reservation and starts the normal
      // retry; a real hold would still need reconciliation.
      if (state.status === 'running' && canCloseInterruptedCall(state, receiptId)) {
        try {
          state = await closeInterruptedCall(reference, state, {
            receiptId, modelId: input.modelId, contextWindow: preparedCalls.get(receiptId)?.contextWindow ?? null,
          })
        } catch (_recordError) {
          return false
        }
        const cause = harnessDiagnosticForFailure(reference.runId, state, error, 'model').code
        // A fault the runner replays (`settleInternalFault`) may also be an Overlay error or a lost tool outcome; the
        // runner tells the model about any tools the interrupted step started. Permanent causes are never retried.
        const retryable = RETRYABLE_INTERRUPTIONS.has(cause)
          || (options?.internalFault === true && INTERNAL_FAULT_CAUSES.has(cause))
        if (!retryable) return false
        const attempt = state.modelRecovery?.attempt ?? 0
        if (attempt > 0 && attempt % MODEL_RETRY_ALERT_EVERY === 0) {
          await reportHarnessRetrying({ runId: reference.runId, code: cause, attempts: attempt, kind: 'model' })
        }
      }
      const receipt = state.latestReceipt
      if (state.status !== 'running' || state.modelReservation || receipt?.id !== receiptId) return false
      if (state.modelRecovery?.receiptId === receiptId) {
        preparedCalls.delete(receiptId)
        return waitForHarnessModelRecovery(reference, receiptId)
      }
      return false
    },
    prepareModel: async request => {
      publicProgressReceipts.set(request.receiptId, request.instructionContext.publicProgress === true)
      activeToolNames = new Set(request.toolNames)
      const limits = await modelLimits(input.modelId)
      const modelContextWindow = limits.contextWindow ?? UNKNOWN_MODEL_CONTEXT_WINDOW
      // The working context is the model's real window; compaction runs only as the
      // prompt approaches it. Callers and the Preview QA hook may choose a smaller one.
      const contextWindow = Math.min(
        input.contextBudgetTokens ?? limits.previewContextBudgetTokens ?? modelContextWindow, modelContextWindow)
      const { messages, instructions, responseMaxOutputTokens } = await prepareHarnessContext(
        request, { contextWindow, modelContextWindow, maxOutputTokens: limits.maxOutputTokens },
        { read: () => readHarnessState(reference), apply: (id, operation) => applyHarnessOperation(reference, id, operation) },
        conversation => prepareHarnessArtifactPrompt({
          reference, state: request.state, messages: conversation, receiptId: request.receiptId,
        }),
        summaryGenerator(compaction, resumableCompactionCycle(request.state.compaction), request.receiptId),
      )
      const prepared = await prepare({
        modelId: input.modelId,
        receiptId: request.receiptId,
        purpose: 'response',
        publicStreamVersion: request.state.policy.publicStreamVersion,
        ...continuationFields(request.instructionContext.truncatedResponse),
        options: {
          ...request.settings,
          maxOutputTokens: responseMaxOutputTokens,
          tools: request.toolDefinitions,
          prompt: [{ role: 'system', content: instructions }, ...messages],
        },
      })
      preparedCalls.set(request.receiptId, prepared)
      recordPreparationMetricIfEligible(
        reference, request.state.policy.publicStreamVersion, request.receiptId, prepared.model.modelId,
      )
      const reasoning = harnessReasoningSetting(input.modelId, request.settings.reasoning,
        request.instructionContext.truncatedResponse, request.state.latestReceipt)
      return {
        messages,
        instructions,
        activeToolNames: request.toolNames,
        model: prepared.model,
        settings: {
          ...request.settings,
          ...(reasoning !== undefined ? { reasoning } : {}),
          maxOutputTokens: responseMaxOutputTokens,
          providerOptions: prepared.options.providerOptions,
        },
      }
    },
    recordModelStep: async (step, receiptId, options) => {
      const prepared = preparedCalls.get(receiptId)
      if (!prepared) {
        if ((await readHarnessState(reference)).latestReceipt?.id === receiptId) return
        throw new FatalError('Model usage has no corresponding prepared dispatch.')
      }
      await settle(step, receiptId, prepared)
      const written = publicHarnessStepPersistence(step, activeToolNames, { textOnly: publicProgressReceipts.get(receiptId) === true })
      const persistence = options?.replacesAnswer
        ? markCorrectedAnswer(written, transcriptPartIdentity(reference.runId, receiptId, 'answer', reference.executionGeneration ?? 0))
        : written
      await writeSettledHarnessTranscriptStep(reference, receiptId, step.stepNumber, persistence)
      if (persistence.content || persistence.parts.length) lastOutputCutOff = persistence.outputLimitReached === true
      preparedCalls.delete(receiptId)
      publicProgressReceipts.delete(receiptId)
    },
  }
}
