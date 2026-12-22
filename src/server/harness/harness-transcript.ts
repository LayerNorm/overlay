import { GENERATED_UI_DATA_TYPE } from '@overlay/chat-core/generated-ui'
import { logger } from '@/server/observability/logger'
import { RUN_QUESTION_TOOL } from '@layernorm/overlay-agent-bridge-protocol'
import type { StepResult, ToolSet } from 'ai'
import { readHarnessState, applyHarnessOperation, type HarnessExecutionReference } from './state-steps'
import { createHarnessDiagnostic, stableHarnessDiagnosticId } from '@overlay/agent-runtime/harness-diagnostic'
import type { HarnessExecutionResult } from './runner'
import type {
  HarnessTranscriptPage,
  HarnessTranscriptPersistence,
  HarnessTranscriptStep,
} from '@overlay/agent-runtime/harness-store'
import { buildAssistantPersistenceFromSteps, compactAssistantPersistenceForConvex, markEarlierOmitted } from '@/shared/chat/persist-assistant-turn'
import { reconcileToolInvocationOutcomes } from '@/shared/chat/tool-outcomes'
import { isPersonalChatWorkToolOutputEnvelope } from '@/shared/agents/personal-chat-work'
import { HARNESS_CONTROL_TOOLS } from './context'
import { stripTextualToolCalls } from './textual-tool-calls'
import { ConvexHarnessRepository } from './ConvexHarnessRepository'
import { readPublicTranscriptStep } from './public-transcript'
import { HarnessAuthorizationError, HarnessPersistenceError } from './harness-diagnostics'
import { withTranscriptPartIds } from '@/shared/chat/transcript-part-identity'
import { joinStepTranscripts, keepCutOffTrailingWhitespace } from '@/shared/chat/step-text-join'

function transcriptError(error: unknown): Error {
  if (error instanceof HarnessAuthorizationError || error instanceof HarnessPersistenceError) return error
  const message = error instanceof Error ? error.message : ''
  if (['HARNESS_TRANSCRIPT_ACCESS_DENIED', 'HARNESS_EXECUTION_NOT_OWNED', 'HARNESS_RUN_NOT_FOUND',
    'CONVERSATION_ACCESS_DENIED'].some(code => message.includes(code))) return new HarnessAuthorizationError()
  return new HarnessPersistenceError()
}

/**
 * WorkflowAgent ends a step that pauses for approval with the paused calls and nothing else: no result, and no
 * approval part. Recorded as they are, those calls read as failed ("Reading failed") above the Approve card, so they are
 * recorded as waiting for approval. The result replaces them once the person approves.
 */
export function withPausedApprovalRequests(step: StepResult<ToolSet>): StepResult<ToolSet> {
  const content = step.content ?? []
  if (!content.length) return step
  const settled = new Set<string>(step.toolResults.map(result => result.toolCallId))
  for (const part of content) {
    if (part.type === 'tool-result' || part.type === 'tool-error') settled.add(part.toolCallId)
    else if (part.type === 'tool-approval-request') settled.add(part.toolCall.toolCallId)
  }
  const paused = step.toolCalls.filter(call => !call.providerExecuted && !settled.has(call.toolCallId)
    && (call as typeof call & { invalid?: boolean }).invalid !== true)
  if (!paused.length) return step
  return {
    ...step,
    content: [...content, ...paused.map(call => ({
      type: 'tool-approval-request' as const, approvalId: `approval-${call.toolCallId}`, toolCall: call,
    }))],
  } as StepResult<ToolSet>
}

/** The step's question to the person, saved as waiting. `recordHarnessRunAnswer` fills in the answer, and the thread then shows both. */
function questionPart(step: StepResult<ToolSet>): Record<string, unknown> | null {
  const call = step.toolCalls.findLast(({ toolName }) => toolName === RUN_QUESTION_TOOL)
  if (!call || (call as typeof call & { invalid?: boolean }).invalid) return null
  const output = step.toolResults.find(({ toolCallId }) => toolCallId === call.toolCallId)?.output as { success?: unknown } | undefined
  if (!output || output.success === false) return null
  return { type: 'tool-invocation', toolInvocation: {
    toolCallId: call.toolCallId, toolName: RUN_QUESTION_TOOL, state: 'input-available', toolInput: call.input,
  } }
}

export function publicHarnessStepPersistence(
  pausedStep: StepResult<ToolSet>,
  activeToolNames: ReadonlySet<string>,
  options: { textOnly?: boolean } = {},
): HarnessTranscriptPersistence {
  const persistence = publicStepWork(pausedStep, activeToolNames, options)
  const question = options.textOnly ? null : questionPart(pausedStep)
  return question ? { ...persistence, parts: [...persistence.parts, question] } : persistence
}

function publicStepWork(
  pausedStep: StepResult<ToolSet>,
  activeToolNames: ReadonlySet<string>,
  options: { textOnly?: boolean } = {},
): HarnessTranscriptPersistence {
  const step = withPausedApprovalRequests(pausedStep)
  if (options.textOnly && step.toolCalls.length) return { content: '', parts: [] }
  const sanitize = (text: string) => stripTextualToolCalls(text, new Set([...HARNESS_CONTROL_TOOLS, ...activeToolNames]))
  const controls = new Set<string>(HARNESS_CONTROL_TOOLS)
  const isPublic = (part: { type: string; toolName?: string; toolCall?: unknown }) => {
    if (options.textOnly) return part.type === 'text'
    const nested = part.toolCall && typeof part.toolCall === 'object' && 'toolName' in part.toolCall
      ? part.toolCall.toolName : undefined
    return !controls.has(part.toolName ?? (typeof nested === 'string' ? nested : ''))
  }
  const displayResult = <T extends { type: string }>(part: T): T => {
    if (part.type !== 'tool-result' || !('output' in part)) return part
    const output = part.output
    if (!output || typeof output !== 'object' || !('display' in output) || !('success' in output)) return part
    return { ...part, output: output.display }
  }
  const publicStep: StepResult<ToolSet> = {
    ...step,
    reasoningText: undefined,
    reasoning: [],
    text: typeof step.text === 'string' ? sanitize(step.text) : step.text,
    content: step.content?.filter(part => part.type !== 'reasoning' && isPublic(part)).map(part => {
      const cleaned = part.type === 'text' && typeof part.text === 'string'
        ? { ...part, text: sanitize(part.text) }
        : part
      return displayResult(cleaned)
    }),
    toolCalls: step.toolCalls.filter(isPublic),
    toolResults: step.toolResults.filter(isPublic).map(displayResult),
  }
  const hasPublicContent = publicStep.text?.trim() || publicStep.toolCalls.length || publicStep.toolResults.length
    || publicStep.content?.some(part => part.type !== 'text' || part.text.trim())
  // Internal-only and reasoning-only steps still have a settled receipt, but no
  // public output. Do not turn hidden bookkeeping into an empty-response bubble.
  if (!hasPublicContent) return { content: '', parts: [] }
  let persistence = buildAssistantPersistenceFromSteps([publicStep], publicStep.text ?? '', { fullValues: true })
  const hasModelText = publicStep.text?.trim() || publicStep.content?.some(part => part.type === 'text' && part.text.trim())
  if (!hasModelText && !persistence.parts.some(part => part.type === GENERATED_UI_DATA_TYPE)) {
    // Keep genuine work-tool rows, without turning their synthesized summaries
    // into additional assistant narration at every journal boundary.
    persistence = { content: '', parts: persistence.parts.filter(part => part.type !== 'text') }
  }
  const parts = persistence.parts.filter(part => part.type !== 'reasoning')
  if (step.finishReason !== 'length') return { ...persistence, parts }
  // The next model call continues this text, so keep the whitespace it stopped on.
  const rawText = typeof step.text === 'string' ? step.text : ''
  const lastText = parts.findLastIndex(part => part.type === 'text' && typeof part.text === 'string')
  return {
    content: keepCutOffTrailingWhitespace(rawText, persistence.content),
    parts: parts.map((part, index) => index === lastText
      ? { ...part, text: keepCutOffTrailingWhitespace(rawText, part.text as string) } : part),
    outputLimitReached: true,
  }
}

export async function writeSettledHarnessTranscriptStep(
  reference: HarnessExecutionReference,
  receiptId: string,
  stepNumber: number,
  persistence: HarnessTranscriptPersistence,
  options: { reconcileToolResults?: boolean } = {},
): Promise<void> {
  'use step'
  try {
    const repository = new ConvexHarnessRepository()
    const state = await repository.get(reference)
    if (!state) throw new HarnessAuthorizationError()
    if (state.policy.publicProgressVersion !== 1 && state.policy.publicStreamVersion !== 1) return
    await repository.writeTranscriptStep({
      actorUserId: reference.actorUserId,
      runId: reference.runId,
      workflowRunId: reference.workflowRunId,
      receiptId,
      stepNumber,
      persistence: reference.runId.startsWith('personal:')
        ? withTranscriptPartIds(reference.runId, receiptId, persistence, state.executionGeneration ?? 0) : persistence,
      ...(options.reconcileToolResults ? { reconcileToolResults: true } : {}),
    })
  } catch (error) {
    throw transcriptError(error)
  }
}

export async function reconcileSettledHarnessTranscriptForDelivery(
  reference: HarnessExecutionReference,
  result: HarnessExecutionResult,
  activeToolNames: ReadonlySet<string>,
  settledTranscript: SettledHarnessTranscriptWindow,
): Promise<SettledHarnessTranscriptWindow> {
  'use step'
  const repository = new ConvexHarnessRepository()
  const state = await repository.get(reference)
  if (!state) throw new HarnessAuthorizationError()
  if (state.policy.publicProgressVersion !== 1 && state.policy.publicStreamVersion !== 1) return settledTranscript
  const candidates = settledTranscriptOutcomeCandidates(result, activeToolNames)
  if (!candidates.length) return settledTranscript
  for (const candidate of candidates) await fillInSettledStep(repository, reference, state.executionGeneration ?? 0, candidate)
  return await readSettledHarnessTranscript(reference)
}

/** Puts tool results that arrived later into the saved step that made the calls. */
async function fillInSettledStep(
  repository: ConvexHarnessRepository,
  reference: HarnessExecutionReference,
  runGeneration: number,
  candidate: SettledTranscriptOutcomeCandidate,
): Promise<void> {
  const current = await repository.getTranscriptStepForReconciliation({
    actorUserId: reference.actorUserId,
    runId: reference.runId,
    workflowRunId: reference.workflowRunId,
    receiptId: candidate.receiptId,
    stepNumber: candidate.stepNumber,
  })
  if (!current) return
  const full = await readPublicTranscriptStep(current, AbortSignal.timeout(120_000))
  const executionGeneration = current.executionGeneration ?? runGeneration
  const currentPersistence = reference.runId.startsWith('personal:')
    ? withTranscriptPartIds(reference.runId, candidate.receiptId, full.persistence, executionGeneration)
    : full.persistence
  const reconciled = reconcileToolInvocationOutcomes(currentPersistence, { content: '', parts: candidate.parts })
  if (!reconciled.changed) return
  const persistence = reference.runId.startsWith('personal:')
    ? withTranscriptPartIds(reference.runId, candidate.receiptId, reconciled.persistence, executionGeneration)
    : reconciled.persistence
  await repository.writeTranscriptStep({
    actorUserId: reference.actorUserId,
    runId: reference.runId,
    workflowRunId: reference.workflowRunId,
    receiptId: candidate.receiptId,
    stepNumber: candidate.stepNumber,
    persistence,
    reconcileToolResults: true,
  })
}

/**
 * Saves the person's answer beside the question they were asked, so the thread keeps both. The run already has the
 * answer, so a failure here is logged and never stops it.
 */
export async function recordHarnessRunAnswer(reference: HarnessExecutionReference, answer: string): Promise<void> {
  'use step'
  try {
    const repository = new ConvexHarnessRepository()
    const state = await repository.get(reference)
    if (!state || state.policy.publicProgressVersion !== 1 && state.policy.publicStreamVersion !== 1) return
    const { steps } = await repository.listTranscriptSteps({
      actorUserId: reference.actorUserId, runId: reference.runId, workflowRunId: reference.workflowRunId, cursor: null,
    })
    // Newest first: the question just answered is the latest one still waiting.
    for (const step of steps) {
      const waiting = step.persistence.parts.map(part => part.toolInvocation as Record<string, unknown> | undefined)
        .find(invocation => invocation?.toolName === RUN_QUESTION_TOOL && invocation.state === 'input-available')
      if (!waiting) continue
      await fillInSettledStep(repository, reference, state.executionGeneration ?? 0, {
        receiptId: step.receiptId, stepNumber: step.stepNumber,
        parts: [{ type: 'tool-invocation', toolInvocation: { ...waiting, state: 'output-available', toolOutput: { answer } } }],
      })
      return
    }
  } catch (error) {
    logger.warn('[harness] could not save the answer to a question in the thread', {
      runId: reference.runId, error: error instanceof Error ? error.name : 'unknown',
    })
  }
}

export async function readSettledHarnessTranscriptPage(
  reference: HarnessExecutionReference,
  cursor: string | null,
): Promise<HarnessTranscriptPage> {
  'use step'
  try {
    const repository = new ConvexHarnessRepository()
    const state = await repository.get(reference)
    if (!state) throw new HarnessAuthorizationError()
    if (state.policy.publicProgressVersion !== 1 && state.policy.publicStreamVersion !== 1) return { steps: [], cursor: '', isDone: true }
    const page = await repository.listTranscriptSteps({
      actorUserId: reference.actorUserId,
      runId: reference.runId,
      workflowRunId: reference.workflowRunId,
      cursor,
    })
    return reference.runId.startsWith('personal:') ? {
      ...page,
      steps: page.steps.map(step => ({
        ...step, persistence: withTranscriptPartIds(reference.runId, step.receiptId, step.persistence, step.executionGeneration ?? 0),
      })),
    } : page
  } catch (error) {
    throw transcriptError(error)
  }
}

const MAX_SETTLED_TRANSCRIPT_STEPS = 500
const MAX_SETTLED_TRANSCRIPT_CHARS = 4_000_000

export type SettledHarnessTranscriptWindow = {
  persistence: HarnessTranscriptPersistence
  steps: HarnessTranscriptStep[]
  truncated: boolean
  newestSequence: number | null
  oldestSequence: number | null
}

type SettledHarnessTranscriptInput = {
  persistence: HarnessTranscriptPersistence
  steps: HarnessTranscriptStep[]
  newestSequence?: number | null
  truncated?: boolean
  oldestSequence?: number | null
}

export function reconcileSettledHarnessTranscriptOutcomes<T extends SettledHarnessTranscriptInput>(
  result: HarnessExecutionResult,
  activeToolNames: ReadonlySet<string>,
  settledTranscript: T,
): { transcript: T; updatedSteps: HarnessTranscriptStep[] } {
  const candidates = settledTranscriptOutcomeCandidates(result, activeToolNames)
  if (!candidates.length) return { transcript: settledTranscript, updatedSteps: [] }
  const candidatesByIdentity = new Map(candidates.map(candidate => [
    JSON.stringify([candidate.receiptId, candidate.stepNumber]), candidate,
  ]))
  const updatedSteps: HarnessTranscriptStep[] = []
  const steps = settledTranscript.steps.map(step => {
    const candidate = candidatesByIdentity.get(JSON.stringify([step.receiptId, step.stepNumber]))
    if (!candidate) return step
    const reconciled = reconcileToolInvocationOutcomes(step.persistence, { content: '', parts: candidate.parts })
    if (!reconciled.changed) return step
    const updated = { ...step, persistence: reconciled.persistence }
    updatedSteps.push(updated)
    return updated
  })
  if (!updatedSteps.length) return { transcript: settledTranscript, updatedSteps }
  const joined = joinStepTranscripts(steps.map(step => step.persistence))
  const compacted = compactHarnessTranscriptPersistence({ content: joined.content, parts: joined.parts })
  return {
    transcript: {
      ...settledTranscript,
      steps,
      persistence: settledTranscript.truncated ? { ...compacted, parts: markEarlierOmitted(compacted.parts) } : compacted,
    } as T,
    updatedSteps,
  }
}

type SettledTranscriptOutcomeCandidate = {
  receiptId: string
  stepNumber: number
  parts: Array<Record<string, unknown>>
}

function settledTranscriptOutcomeCandidates(
  result: HarnessExecutionResult,
  activeToolNames: ReadonlySet<string>,
): SettledTranscriptOutcomeCandidate[] {
  const origins = new Map<string, { receiptId: string; stepNumber: number; toolName: string }>()
  result.steps.forEach((step, index) => {
    const receiptId = result.stepReceiptIds?.[index]
    if (!receiptId) return
    for (const call of step.toolCalls) {
      if (activeToolNames.has(call.toolName) && !origins.has(call.toolCallId)) {
        origins.set(call.toolCallId, { receiptId, stepNumber: step.stepNumber, toolName: call.toolName })
      }
    }
  })
  if (!origins.size) return []

  const unwrapToolResult = <T extends { type: string }>(part: T): T => {
    if (part.type !== 'tool-result' || !('output' in part)
      || !isPersonalChatWorkToolOutputEnvelope(part.output)) return part
    return { ...part, output: part.output.display }
  }
  const observedSteps = result.steps.map(step => ({
    ...step,
    content: step.content?.map(unwrapToolResult),
    toolResults: step.toolResults.map(unwrapToolResult),
  }))
  const observed = buildAssistantPersistenceFromSteps(observedSteps, '', { fullValues: true })
  const candidates = new Map<string, SettledTranscriptOutcomeCandidate>()
  for (const part of observed.parts) {
    if (part.type !== 'tool-invocation') continue
    const invocation = part.toolInvocation as Record<string, unknown>
    const origin = origins.get(String(invocation.toolCallId))
    if (!origin || origin.toolName !== invocation.toolName) continue
    const key = JSON.stringify([origin.receiptId, origin.stepNumber])
    const candidate = candidates.get(key) ?? {
      receiptId: origin.receiptId,
      stepNumber: origin.stepNumber,
      parts: [],
    }
    candidate.parts.push(part)
    candidates.set(key, candidate)
  }
  return [...candidates.values()]
}

export function compactHarnessTranscriptPersistence(input: HarnessTranscriptPersistence): HarnessTranscriptPersistence {
  const contentPrefix = '[earlier transcript content omitted]\n\n'
  const content = input.content.length > 160_000
    ? `${contentPrefix}${input.content.slice(-(160_000 - contentPrefix.length))}` : input.content
  const parts = input.parts.map(part => {
    if (part.type !== 'text' || typeof part.text !== 'string' || part.text.length <= 80_000) return part
    return { ...part, text: `[earlier text omitted]\n\n${part.text.slice(-79_970)}` }
  })
  return compactAssistantPersistenceForConvex({ content, parts })
}

export async function readSettledHarnessTranscript(
  reference: HarnessExecutionReference,
  pageReader: typeof readSettledHarnessTranscriptPage = readSettledHarnessTranscriptPage,
): Promise<{
  persistence: HarnessTranscriptPersistence
  steps: HarnessTranscriptStep[]
  truncated: boolean
  newestSequence: number | null
  oldestSequence: number | null
}> {
  let cursor: string | null = null
  const newestFirst: HarnessTranscriptStep[] = []
  let totalChars = 0
  let pageCount = 0
  let truncated = false
  while (true) {
    const page = await pageReader(reference, cursor)
    if (!page || !Array.isArray(page.steps) || typeof page.isDone !== 'boolean'
      || (page.cursor !== null && typeof page.cursor !== 'string')) throw new HarnessPersistenceError()
    for (let index = 0; index < page.steps.length; index++) {
      const step = page.steps[index]!
      if (!step || typeof step.receiptId !== 'string' || !Number.isSafeInteger(step.sequence)
        || !Number.isSafeInteger(step.stepNumber) || !step.persistence
        || typeof step.persistence.content !== 'string' || !Array.isArray(step.persistence.parts)) {
        throw new HarnessPersistenceError()
      }
      const serialized = JSON.stringify(step.persistence)
      if (typeof serialized !== 'string') throw new HarnessPersistenceError()
      const stepChars = serialized.length
      if (newestFirst.length >= MAX_SETTLED_TRANSCRIPT_STEPS
        || totalChars + stepChars > MAX_SETTLED_TRANSCRIPT_CHARS) {
        truncated = true
        break
      }
      totalChars += stepChars
      newestFirst.push(step)
      if (newestFirst.length >= MAX_SETTLED_TRANSCRIPT_STEPS
        || totalChars >= MAX_SETTLED_TRANSCRIPT_CHARS) {
        truncated = !page.isDone || index < page.steps.length - 1
        break
      }
    }
    if (truncated || newestFirst.length >= MAX_SETTLED_TRANSCRIPT_STEPS
      || totalChars >= MAX_SETTLED_TRANSCRIPT_CHARS) break
    if (page.isDone) break
    if (++pageCount >= Math.ceil(MAX_SETTLED_TRANSCRIPT_STEPS / 25)) throw new HarnessPersistenceError()
    if (!page.cursor || page.cursor === cursor) throw new HarnessPersistenceError()
    cursor = page.cursor
  }
  const newestSequence = newestFirst[0]?.sequence ?? null
  const oldestSequence = newestFirst.at(-1)?.sequence ?? null
  const steps = newestFirst.reverse()
  const joined = joinStepTranscripts(steps.map(step => step.persistence))
  const compacted = compactHarnessTranscriptPersistence({ content: joined.content, parts: joined.parts })
  // The steps left out are still in the full trace. The mark is how the reply shows there is more to load.
  const persistence = truncated ? { ...compacted, parts: markEarlierOmitted(compacted.parts) } : compacted
  return {
    persistence, steps, truncated,
    newestSequence,
    oldestSequence,
  }
}

/** A journal outage must not strand finalization or cause work to run again. */
export async function readHarnessTranscriptForDelivery(
  reference: HarnessExecutionReference,
  result: HarnessExecutionResult,
  reader: typeof readSettledHarnessTranscript = readSettledHarnessTranscript,
): Promise<SettledHarnessTranscriptWindow | undefined> {
  try {
    return await reader(reference)
  } catch (error) {
    if (error instanceof HarnessAuthorizationError) throw error
    const state = await readHarnessState(reference)
    if (state.workflowRunId !== reference.workflowRunId
      || (state.executionGeneration ?? 0) !== (reference.executionGeneration ?? 0)) throw new HarnessAuthorizationError()
    const operationId = 'transcript-read'
    const diagnostic = createHarnessDiagnostic({
      diagnosticId: stableHarnessDiagnosticId(state.runId, operationId, state.revision),
      code: 'PERSISTENCE_FAILED', stage: 'persistence', operationId, occurredAt: Date.now(),
    })
    result.snapshot = await applyHarnessOperation(reference, 'transcript-read-failed', { type: 'record_diagnostic', diagnostic })
    return undefined
  }
}
