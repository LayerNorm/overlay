import type { LanguageModelV4FunctionTool } from '@ai-sdk/provider'
import { createHarnessDiagnostic, stableHarnessDiagnosticId, type HarnessDiagnosticCode } from '@overlay/agent-runtime/harness-diagnostic'
import { reportHarnessRetrying } from './harness-alerts'
import { HARNESS_SILENT_TOOL_BATCHES } from './public-progress'
import { WorkflowAgent } from '@ai-sdk/workflow'
import { isLoopFinished, type ModelMessage, type StepResult, type ToolSet } from 'ai'
import {
  assertHarnessRunnable,
  HarnessDeadlineExceededError,
  harnessCompletionIssues,
  hasRunnableHarnessMilestones,
  type HarnessSnapshot,
} from '@overlay/agent-runtime/harness-state'
import { createHarnessAuthorizedTools } from './authorized-tools'
import {
  buildHarnessInstructions, buildHarnessStepInstructions,
  HARNESS_COMPLETION_CHECK_MESSAGE, HARNESS_COMPLETION_CHECK_MIN_TOOL_CALLS, HARNESS_COMPLETION_CHECK_UNCHANGED,
  HARNESS_CONTROL_TOOLS, harnessProgressFingerprint, hasPendingHarnessAnswer,
} from './context'
import { buildHarnessCheckpoint } from './continuity'
import type { HarnessApprovalRequest, HarnessExecutionPorts, HarnessModelSettings, HarnessRunnerCheckpoint } from './ports'
import { stickyGatewayUpstream, withoutHarnessStateMessages } from './prompt-cache'
import { HarnessLanguageModel, type HarnessModelReference } from './secure-model'
import type { HarnessToolApprovals } from './tool-approvals'
import { assertNoControlToolReplacement, prepareToolDefinitions } from './tool-definitions'
import { harnessModelResponseFailure } from './model-usage'
import { HarnessYield, runHarnessModelInvocation, terminateOnProviderFailure } from './model-recovery'
import {
  captureObservedToolOutcome,
  withObservedToolOutcomes,
  type AuthenticatedToolDenial,
  type ObservedToolOutcome,
} from './tool-outcome-persistence'
import { stripTextualToolCalls, TEXTUAL_TOOL_CALL_MARKERS } from './textual-tool-calls'
import { HarnessWaitRollover } from './waits'
import { harnessRetryPauseMs, saveObservedUsage } from './observed-usage'
import { describeHarnessFailureCause, harnessDiagnosticForFailure } from './harness-diagnostics'
import { buildHarnessRunnerCheckpoint } from './runner-checkpoint'
import {
  handleWaitingState as handleHarnessWaitingState,
  resumePendingApprovals,
  unresolvedApprovalCalls,
} from './runner-waiting'

export type HarnessExecutionInput = {
  instructions: string
  messages: ModelMessage[]
  model: HarnessModelReference
  tools: ToolSet
  settings?: HarnessModelSettings
  continuation?: HarnessRunnerCheckpoint
  /** Ask once for a check against the request before a run that did real work finishes. */
  completionCheck?: boolean
}

export type HarnessExecutionResult = {
  outcome: 'finished' | 'blocked' | 'already_running' | 'continued'
  snapshot: HarnessSnapshot
  messages: ModelMessage[]
  steps: StepResult<ToolSet>[]
  stepReceiptIds?: Array<string | undefined>
}

function isTerminal(state: HarnessSnapshot) {
  return ['completed', 'failed', 'cancelled'].includes(state.status)
}

function onlyChildrenRemain(state: HarnessSnapshot) {
  return state.children.some(child => child.status === 'running') && !hasRunnableHarnessMilestones(state)
}

type HarnessWaitingOutcome =
  | { kind: 'blocked'; snapshot: HarnessSnapshot }
  | { kind: 'restart'; messages: ModelMessage[]; invocation: number; resetStagnation: boolean }

async function processHarnessWait(input: {
  state: HarnessSnapshot
  messages: ModelMessage[]
  ports: HarnessExecutionPorts
  invocation: number
  pendingApproval: { requests: HarnessApprovalRequest[]; segment: number } | undefined
  tools: ToolSet
  approvals: HarnessToolApprovals
  authenticatedDenials: Map<string, AuthenticatedToolDenial>
}): Promise<HarnessWaitingOutcome | { kind: 'handoff' } | null> {
  try {
    if (input.pendingApproval) {
      const approval = await resumePendingApprovals(input.pendingApproval.requests, input.tools, input.messages,
        input.ports, input.pendingApproval.segment, input.approvals, input.authenticatedDenials)
      if (approval.kind === 'blocked') return approval
      return { kind: 'restart', messages: approval.messages, invocation: input.invocation, resetStagnation: approval.resetStagnation }
    }
    return await handleHarnessWaitingState(input.state, input.messages, input.ports, input.invocation)
  } catch (error) {
    if (error instanceof HarnessWaitRollover) return { kind: 'handoff' }
    throw error
  }
}

function segmentLimitReached(
  state: HarnessSnapshot,
  modelCall: number,
  segmentModelCallStart: number,
  segmentStartedAt: number,
): boolean {
  return state.status !== 'waiting_for_authorization'
    && (modelCall - segmentModelCallStart >= 32 || Date.now() - segmentStartedAt >= 60 * 60_000)
}

function confirmedModelPause(
  state: HarnessSnapshot,
  receiptId: string,
  executionOwner: string,
  executionGeneration: number,
): boolean {
  const ownerMatches = state.workflowRunId === executionOwner
    && (state.executionGeneration ?? 0) === executionGeneration
  return ownerMatches && receiptId.startsWith('model:')
    && state.status === 'waiting_for_input' && state.blocker?.kind === 'budget'
}

function activeModelTools(
  current: HarnessSnapshot,
  preparedActiveToolNames: string[],
  tools: ToolSet,
  controls: Set<string>,
  complete: boolean,
): string[] {
  const allowed = new Set(preparedActiveToolNames)
  return Object.keys(tools).filter(name => complete
    ? (hasPendingHarnessAnswer(current) && controls.has(name))
      || (current.children.length > 0 && (name === 'harness_read_child'
        || (name === 'read_agent_reply' && current.policy.allowedToolIds.includes(name) && allowed.has(name))))
    : controls.has(name) || (current.policy.allowedToolIds.includes(name) && allowed.has(name)))
}

function withStableToolCatalog(
  reference: HarnessModelReference | undefined,
  activeTools: string[],
  authorizedCatalog: () => LanguageModelV4FunctionTool[],
  isolated = false,
): HarnessModelReference | undefined {
  if (reference?.modelId !== 'openai/gpt-6.2-sol' || reference.purpose !== 'response'
    || (!isolated && !reference.native && !reference.personal)) return reference
  const catalog = authorizedCatalog()
  return catalog.length > activeTools.length ? { ...reference, openAIStableTools: { catalog } } : reference
}

function assertPreparedModelAuthority(
  prepared: Awaited<ReturnType<HarnessExecutionPorts['prepareModel']>>,
  credentialOwnerId: string,
): void {
  if (prepared.model && prepared.model.credentialOwnerId !== credentialOwnerId) {
    throw new Error('Model routing cannot change the credential owner.')
  }
}

async function acquireHarnessExecution(
  ports: HarnessExecutionPorts,
  messages: ModelMessage[],
  deliverySteps: StepResult<ToolSet>[],
  executionOutcomes: Map<string, ObservedToolOutcome>,
  authenticatedDenials: Map<string, AuthenticatedToolDenial>,
): Promise<
  | { outcome: HarnessExecutionResult }
  | { initial: HarnessSnapshot; executionOwner: string; executionGeneration: number }
> {
  const initial = await ports.read()
  if (isTerminal(initial)) {
    return { outcome: withObservedToolOutcomes({ outcome: 'finished', snapshot: initial, messages, steps: deliverySteps }, executionOutcomes, authenticatedDenials) }
  }
  if (!await ports.claim()) {
    return { outcome: withObservedToolOutcomes({ outcome: 'already_running', snapshot: await ports.read(), messages, steps: deliverySteps }, executionOutcomes, authenticatedDenials) }
  }
  const claimedState = await ports.read()
  const executionOwner = claimedState.workflowRunId
  if (!executionOwner) throw new Error('Harness execution has no current workflow owner.')
  return { initial, executionOwner, executionGeneration: claimedState.executionGeneration ?? 0 }
}

async function shouldRecoverModelInvocation(
  recovered: boolean,
  lastStep: StepResult<ToolSet> | undefined,
  receiptId: string,
  ports: HarnessExecutionPorts,
): Promise<boolean> {
  if (recovered) return true
  if (!lastStep || !harnessModelResponseFailure(lastStep)) return false
  return await ports.recoverModelFailure?.(receiptId) ?? false
}


// A temporary fault inside a model invocation (an Overlay error, a dropped connection, a provider outage) never ends
// the run: the step is replayed from its last boundary after a growing pause. A fault that keeps repeating is reported
// as an alert (`reportHarnessRetrying`) instead of stopping the run, so a person sees it and fixes the cause.
const RESUMABLE_FAULTS = new Set<HarnessDiagnosticCode>([
  'INTERNAL_ERROR', 'MODEL_OUTCOME_UNKNOWN', 'TOOL_OUTCOME_UNKNOWN', 'PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE',
  'PROVIDER_RATE_LIMIT', 'BACKEND_UNAVAILABLE',
])

type InvocationOutcome = Awaited<ReturnType<typeof runHarnessModelInvocation>>

/**
 * Replays allowed for a fault the run's own records refused (a `FatalError` from a harness operation). Such a refusal
 * repeats the same way on every replay, so after a few tries the run stops with a diagnostic instead of looping for days.
 */
export const MAX_REJECTED_OPERATION_REPLAYS = 3

function isRejectedHarnessOperation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'name' in error && error.name === 'FatalError')
}

async function resumeAfterInternalFault(
  invoke: () => Promise<InvocationOutcome>,
  resume: (error: unknown) => Promise<InvocationOutcome | null>,
): Promise<InvocationOutcome> {
  try {
    return await invoke()
  } catch (error) {
    const resumed = await resume(error)
    if (!resumed) throw error
    return resumed
  }
}

/**
 * The first model call number not used yet. A call whose receipt is saved already happened, so its number can't be
 * reserved again: replaying it would reuse the recorded reservation, find no open one, and yield forever.
 */
export function firstUnsettledModelCall(state: Pick<HarnessSnapshot, 'latestReceipt'>, modelCall: number): number {
  const settled = /^model:(\d+)$/.exec(state.latestReceipt?.id ?? '')
  return settled && Number(settled[1]) >= modelCall ? Number(settled[1]) + 1 : modelCall
}

/** Returns the next model call number when the run may replay from its last boundary, else null. */
export async function settleInternalFault(
  error: unknown,
  ports: Pick<HarnessExecutionPorts, 'read' | 'recoverModelFailure' | 'pause'>,
  execution: { executionOwner: string; executionGeneration: number; modelCall: number; toolsStarted: number; resumes: number },
): Promise<number | null> {
  const state = await ports.read()
  if (state.status !== 'running' || state.workflowRunId !== execution.executionOwner
    || (state.executionGeneration ?? 0) !== execution.executionGeneration) return null
  const code = harnessDiagnosticForFailure(state.runId, state, error, 'model').code
  if (!RESUMABLE_FAULTS.has(code)) return null
  if (isRejectedHarnessOperation(error) && execution.resumes >= MAX_REJECTED_OPERATION_REPLAYS) return null
  const reservation = state.modelReservation
  // eslint-disable-next-line no-console
  console.warn(`[harness] resuming after a temporary fault ${JSON.stringify({
    runId: state.runId, code, resumes: execution.resumes, toolsStarted: execution.toolsStarted,
    reserved: reservation?.id ?? null, cause: describeHarnessFailureCause(error),
  })}`)
  if (execution.resumes > 0 && execution.resumes % 5 === 0) {
    await reportHarnessRetrying({ runId: state.runId, code, attempts: execution.resumes, kind: 'fault' })
  }
  if (!reservation) {
    await ports.pause?.(harnessRetryPauseMs(execution.resumes))
    return firstUnsettledModelCall(state, execution.modelCall)
  }
  // The interrupted call is settled as a zero-usage receipt, which also paces the retry.
  if (!await ports.recoverModelFailure?.(reservation.id, error, { internalFault: true })) return null
  return reservation.id === `model:${execution.modelCall}` ? execution.modelCall + 1 : execution.modelCall
}

/** Told to the model when its step was cut off after tools had started, so it checks before repeating them. */
export function interruptedStepNote(toolNames: string[]): string {
  const names = [...new Set(toolNames)].slice(0, 20).join(', ')
  return `Your previous step was interrupted after it had started these tool calls: ${names}. Their results were lost, `
    + 'so each may or may not have taken effect. Check the current state before repeating any of them, and do not '
    + 'redo an action that already happened.'
}

/** Told to the model when the same step keeps failing before it finishes, typically because it is too large. */
export const REPEATED_FAILURE_NOTE = 'Your last attempts at this step failed before they finished. If you were writing '
  + 'a large file or a long reply in one go, split it into several smaller pieces (write the first part, then add the '
  + 'rest in later steps), and run long commands with computer_terminal instead of waiting for them in one call.'

/** The replayed prompt, with the notes the model needs to avoid repeating work or the same failure. */
export function withRecoveryNotes(messages: ModelMessage[], interruptionNote: string | undefined, consecutiveFailures: number): ModelMessage[] {
  const notes = [
    ...(interruptionNote ? [interruptionNote] : []),
    ...(consecutiveFailures >= 2 ? [REPEATED_FAILURE_NOTE] : []),
  ]
  return notes.length ? [...messages, { role: 'user', content: notes.join('\n\n') }] : messages
}

export const HARNESS_CUT_OFF_CONTINUATION_MESSAGE = 'Your previous message stopped at the output limit. Continue it from the exact character where it stopped, even mid-word or mid-sentence. If it stopped after a complete word, begin with the space or punctuation that comes next. Output only the continuation: no preamble, acknowledgement or restart, and do not repeat anything already written.'

// After this many checkpoints without plan or evidence progress, the next call gets a
// recovery hint. Nothing pauses or stops a run for lack of progress: the workspace
// budget is the only automatic limit.
const STAGNATION_RECOVERY_START = 2

type InvocationContinuation =
  | { kind: 'finished'; snapshot: HarnessSnapshot }
  | { kind: 'completion_check'; answer: string }
  | { kind: 'continue'; stagnantSegments: number; finalAnswerRequired: boolean }

async function finishOrCheckpointInvocation(
  state: HarnessSnapshot,
  ports: HarnessExecutionPorts,
  segment: number,
  before: string,
  runSteps: StepResult<ToolSet>[],
  toolNames: ReadonlySet<string>,
  truncatedResponse: boolean,
  stagnantSegments: number,
  completionCheckDue = false,
  preCheckAnswer?: string,
): Promise<InvocationContinuation> {
  const assignmentIssues = await ports.readAssignmentIssues?.() ?? []
  if (onlyChildrenRemain(state) && !assignmentIssues.length) {
    await ports.apply(`wait-children:${segment}`, { type: 'wait_for_children' })
    return { kind: 'continue', stagnantSegments, finalAnswerRequired: false }
  }
  const completionIssues = [...harnessCompletionIssues(state), ...assignmentIssues]
  const latestAnswer = latestFinalAnswerText(runSteps, toolNames)
  // A check that changed nothing keeps the answer it checked as the result.
  const resultSummary = preCheckAnswer && latestAnswer.trim() === HARNESS_COMPLETION_CHECK_UNCHANGED ? preCheckAnswer : latestAnswer
  const finalAnswerRequired = !truncatedResponse && !completionIssues.length && !resultSummary
  if (!truncatedResponse && !completionIssues.length && resultSummary && completionCheckDue) {
    return { kind: 'completion_check', answer: resultSummary }
  }
  if (!truncatedResponse && !completionIssues.length && resultSummary) {
    const completed = await ports.apply(`finish:${segment}`, {
      type: 'finish', ...(resultSummary ? { resultSummary: resultSummary.slice(0, 8_000) } : {}),
    })
    return { kind: 'finished', snapshot: completed }
  }
  const nextStagnantSegments = harnessProgressFingerprint(state) === before ? stagnantSegments + 1 : 0
  await ports.apply(`checkpoint:${segment}`, {
    type: 'checkpoint',
    summary: JSON.stringify(buildHarnessCheckpoint(state)),
    purpose: 'continuation',
    unverifiedNarrative: truncatedResponse
      ? cutOffResponseNarrative(latestCheckpointSummaryText(runSteps, toolNames))
      : latestCheckpointSummaryText(runSteps, toolNames).slice(0, 8_000),
  })
  return { kind: 'continue', stagnantSegments: nextStagnantSegments, finalAnswerRequired }
}

// WorkflowAgent ends its loop at an output-limit finish without adding that
// response to its history, so the next call would never see what was written.
// Keep a run on one Gateway upstream so its prompt cache is reused (see prompt-cache.ts).
function withGatewayUpstream<T extends { providerOptions?: Record<string, Record<string, unknown>> }>(settings: T, upstream: string): T {
  const gateway = settings.providerOptions?.gateway
  if (gateway?.order !== undefined || gateway?.only !== undefined) return settings
  return { ...settings, providerOptions: { ...settings.providerOptions, gateway: { ...gateway, order: [upstream] } } }
}

export function withCutOffResponse(messages: ModelMessage[], step: StepResult<ToolSet> | undefined): ModelMessage[] {
  if (step?.finishReason !== 'length' || !step.text || messages.at(-1)?.role === 'assistant') return messages
  return [...messages, { role: 'assistant', content: [{ type: 'text', text: step.text }] }]
}

const CUT_OFF_TAIL_CHARACTERS = 600

// The working state outranks conversation history. A cut-off response's opening
// characters there make the model resume from where that excerpt ends, so name
// the response's true end instead; the full text stays the last assistant turn.
export function cutOffResponseNarrative(text: string): string {
  const tail = text.length > CUT_OFF_TAIL_CHARACTERS ? `…${text.slice(-CUT_OFF_TAIL_CHARACTERS)}` : text
  return 'The latest assistant message stopped at the output limit and is already saved and shown to the person. '
    + `It ends exactly with: ${JSON.stringify(tail)}`
}

/** Clears the text of the newest answer, and of the cut-off calls it continued, once a corrected answer replaces it. */
function dropLastAnswer(steps: StepResult<ToolSet>[]): void {
  let index = steps.findLastIndex(step => step.text?.trim())
  while (index >= 0) {
    const step = steps[index]!
    steps[index] = { ...step, text: '', content: step.content.filter(part => part.type !== 'text') }
    index--
    if (steps[index]?.finishReason !== 'length' || !steps[index]?.text?.trim()) return
  }
}

function latestFinalAnswerText(
  steps: StepResult<ToolSet>[],
  toolNames: ReadonlySet<string>,
): string {
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index]
    // Marking a step done after writing the answer doesn't replace that answer.
    if (step.toolCalls.some(call => call.toolName !== 'harness_update_step')) break
    if (TEXTUAL_TOOL_CALL_MARKERS.some(marker => step.text?.includes(marker))) return ''
    const text = stripTextualToolCalls(step.text ?? '', toolNames)
    if (text) return text
    if (step.text?.trim()) return ''
  }
  return ''
}

function latestCheckpointSummaryText(steps: StepResult<ToolSet>[], toolNames: ReadonlySet<string>): string {
  for (let index = steps.length - 1; index >= 0; index--) {
    const text = stripTextualToolCalls(steps[index]?.text ?? '', toolNames)
    if (text) return text
  }
  return ''
}

async function authorizeModelBoundary(
  state: HarnessSnapshot,
  ports: HarnessExecutionPorts,
  operationId: string,
): Promise<HarnessSnapshot> {
  // Only an explicit deadline stops a run here. Spending is checked against the
  // real workspace balance at dispatch, never against an estimate of the call.
  if (state.status === 'running') {
    try {
      assertHarnessRunnable(state, Date.now())
    } catch (error) {
      if (!(error instanceof HarnessDeadlineExceededError)) throw error
      const diagnostic = createHarnessDiagnostic({
        diagnosticId: stableHarnessDiagnosticId(state.runId, operationId, state.revision),
        code: 'TASK_DEADLINE', stage: 'model', operationId, occurredAt: Date.now(),
      })
      await ports.apply(operationId, {
        type: 'block', blocker: { kind: 'budget',
          question: 'This task reached its authorized run deadline. Review the saved work before starting another task.' },
        diagnostic,
      })
      throw new HarnessYield(`model:${operationId.split(':').at(-1)}`)
    }
  }
  if (state.status !== 'running') {
    const receiptId = operationId.startsWith('budget:') ? `model:${operationId.split(':').at(-1)}` : state.latestReceipt?.id
    if (receiptId) throw new HarnessYield(receiptId)
    throw new Error('Harness execution is not runnable.')
  }
  return state
}

// Called inside a surface's workflow, never inside a single durable step.
// WorkflowAgent owns model/tool iteration; this controller owns task completion.
export async function runOverlayHarness(input: HarnessExecutionInput, ports: HarnessExecutionPorts): Promise<HarnessExecutionResult> {
  return executeHarness(input, ports, reference => new HarnessLanguageModel(reference), false)
}

// Dependency injection is confined to the isolated executable. Hosted calls always use secure dispatch.
export async function executeHarness(
  input: HarnessExecutionInput, ports: HarnessExecutionPorts,
  createModel: (reference: HarnessModelReference) => import('@ai-sdk/provider').LanguageModelV4,
  isolated: boolean,
): Promise<HarnessExecutionResult> {
  if (input.messages.some(message => message.role === 'system')) throw new Error('Supply trusted system content through harness instructions, not conversation messages.')
  let messages = input.continuation?.messages ?? input.messages
  const stepReceiptIds: Array<string | undefined> = input.continuation?.stepReceiptIds ?? Array(input.continuation?.deliverySteps?.length ?? 0).fill(undefined)
  const receiptIdsByStep = new WeakMap<StepResult<ToolSet>, string>()
  const deliverySteps: StepResult<ToolSet>[] = [...(input.continuation?.deliverySteps ?? [])]
  const executionOutcomes = new Map<string, ObservedToolOutcome>(input.continuation?.executionOutcomes)
  const authenticatedDenials = new Map<string, AuthenticatedToolDenial>(input.continuation?.authenticatedDenials)
  const controls = new Set<string>(HARNESS_CONTROL_TOOLS)
  const toolNames = new Set([...Object.keys(input.tools), ...HARNESS_CONTROL_TOOLS])
  assertNoControlToolReplacement(input.tools, controls)
  const acquisition = await acquireHarnessExecution(ports, messages, deliverySteps, executionOutcomes, authenticatedDenials)
  if ('outcome' in acquisition) return acquisition.outcome
  let observedState = acquisition.initial
  const { executionOwner, executionGeneration } = acquisition
  const publicProgressEnabled = acquisition.initial.policy.publicProgressVersion === 1
  // The first model call acknowledges and works in one step; a separate call here
  // would answer simple questions before the real call starts.
  let publicProgressDue = publicProgressEnabled && (input.continuation?.publicProgress?.due ?? false)
  let publicProgressActive = false
  let silentToolBatches = input.continuation?.publicProgress?.silentToolBatches ?? 0
  // A tool failed and no text has explained it yet. The next silent tool batch posts a progress update; a step that
  // answers explains the failure itself, so a separate update there would only repeat the answer.
  let unexplainedToolFailure = false
  // Tools that began running since the last model boundary. An interrupted step that started any is replayed with a
  // note naming them, so the model checks whether they took effect instead of repeating them blindly.
  let toolsStartedSinceBoundary = 0
  let toolNamesStartedSinceBoundary: string[] = []
  let internalFaultResumes = 0
  let interruptionNote: string | undefined
  // A child joined inside a tool call can outlast this workflow segment. The tool
  // then returns the child as still working and the run moves to its next segment.
  let joinRolledOver = false
  const toolPorts: HarnessExecutionPorts = Object.assign(Object.create(ports) as HarnessExecutionPorts, {
    waitForChildren: async (childRunIds: string[]) => {
      try {
        await ports.waitForChildren(childRunIds)
      } catch (error) {
        if (!(error instanceof HarnessWaitRollover)) throw error
        joinRolledOver = true
      }
    },
  })
  const { tools, approvals } = createHarnessAuthorizedTools(input.tools, toolPorts, controls, input.continuation?.toolApprovals, {
    publicProgress: () => publicProgressActive,
    toolStarted: (name: string) => { toolsStartedSinceBoundary++; toolNamesStartedSinceBoundary.push(name) },
  })
  const toolDefinitions = await prepareToolDefinitions(tools)
  const instructions = buildHarnessInstructions(input.instructions)
  let truncatedResponse = input.continuation?.truncatedResponse ?? false
  let finalAnswerRequired = input.continuation?.finalAnswerRequired ?? false
  let invocation = input.continuation?.invocation ?? 0
  let modelCall = input.continuation?.modelCall ?? 0
  let stagnantSegments = input.continuation?.stagnantSegments ?? 0
  let completionCheckDone = input.continuation?.completionCheckDone ?? false
  let preCheckAnswer = input.continuation?.preCheckAnswer
  const segmentStartedAt = Date.now()
  const segmentModelCallStart = modelCall
  let pendingApproval = input.continuation?.pendingApproval
  const handoff = async (): Promise<HarnessExecutionResult> => {
    const checkpoint = buildHarnessRunnerCheckpoint({
      messages, invocation, modelCall, stagnantSegments, finalAnswerRequired, truncatedResponse, completionCheckDone, preCheckAnswer,
      segmentStartedAt: Date.now(), deliverySteps, pendingApproval, toolApprovals: approvals.snapshot(),
      executionOutcomes, authenticatedDenials, stepReceiptIds, publicProgress: { due: publicProgressDue, silentToolBatches },
    })
    if ((await ports.read()).modelReservation) throw new Error('HARNESS_CONTINUATION_HAS_UNRESOLVED_MODEL_RESERVATION')
    const handedOff = await ports.continueExecution(checkpoint)
    return withObservedToolOutcomes({ outcome: 'continued', snapshot: handedOff, messages, steps: deliverySteps, stepReceiptIds },
      executionOutcomes, authenticatedDenials)
  }

  while (true) {
    const state = await ports.read()
    if (isTerminal(state)) {
      return withObservedToolOutcomes({ outcome: 'finished', snapshot: state, messages, steps: deliverySteps, stepReceiptIds }, executionOutcomes, authenticatedDenials)
    }
    if (joinRolledOver || segmentLimitReached(state, modelCall, segmentModelCallStart, segmentStartedAt)) return handoff()
    const waiting = await processHarnessWait({
      state, messages, ports, invocation, pendingApproval, tools, approvals, authenticatedDenials,
    })
    if (waiting?.kind === 'handoff') return handoff()
    if (waiting) {
      if (waiting.kind === 'blocked') {
        return withObservedToolOutcomes({ outcome: 'blocked', snapshot: waiting.snapshot, messages, steps: deliverySteps, stepReceiptIds }, executionOutcomes, authenticatedDenials)
      }
      messages = waiting.messages
      invocation = waiting.invocation
      if (waiting.resetStagnation) stagnantSegments = 0
      pendingApproval = undefined
      continue
    }
    const segment = invocation++
    const checking = Boolean(preCheckAnswer)
    const commentaryInvocation = publicProgressDue && !checking
    if (commentaryInvocation) {
      publicProgressDue = false
      publicProgressActive = true
    }
    let commentaryText = ''
    let commentaryAttemptedTool = false
    let failedToolResultObserved = false
    const before = harnessProgressFingerprint(state)
    let previous = before
    let stagnantCalls = 0
    let invocationSteps: StepResult<ToolSet>[] = []
    let invocationMessages = messages
    const settledSteps: StepResult<ToolSet>[] = []
    let recoverySteps: StepResult<ToolSet>[] = []
    let recoveryMessages = messages
    let preparedReceiptId = `model:${modelCall}`
    const recordedSteps = new Set<number>()
    const receiptByStepNumber = new Map<number, string>()
    // Steps the SDK reported whose usage is not saved yet. It hides callback errors, so the runner saves them itself.
    const unsavedSteps = new Map<number, Parameters<HarnessExecutionPorts['recordModelStep']>[0]>()
    // Keep the original SDK steps for the model and completion decision. The journal
    // and final delivery retain real tool activity, but only the corrected answer is public.
    const forDelivery = <T extends StepResult<ToolSet>>(step: T): T => {
      if (!checking || (step.text?.trim() !== HARNESS_COMPLETION_CHECK_UNCHANGED
        && !step.toolCalls.some(call => call.toolName !== 'harness_update_step'))) return step
      return {
        ...step, text: '', reasoning: [], reasoningText: undefined,
        content: step.content.filter(part => part.type !== 'text' && part.type !== 'reasoning'),
      }
    }
    // The check rewrote the answer. A note much shorter than the answer is not a rewrite, so both stay.
    const replacesAnswer = (step: StepResult<ToolSet>): boolean => {
      const text = checking ? stripTextualToolCalls(forDelivery(step).text ?? '', toolNames).trim() : ''
      const continuesCorrection = truncatedResponse && Boolean(deliverySteps.at(-1)?.text?.trim())
      return Boolean(text) && !continuesCorrection && text.length * 4 >= preCheckAnswer!.length
    }
    const deliver = (steps: StepResult<ToolSet>[]) => {
      for (const step of steps) {
        if (replacesAnswer(step)) dropLastAnswer(deliverySteps)
        deliverySteps.push(forDelivery(step))
      }
    }
    const recordModelStep = async (step: Parameters<HarnessExecutionPorts['recordModelStep']>[0]) => {
      const receiptId = receiptByStepNumber.get(step.stepNumber) ?? `model:${modelCall++}`
      receiptByStepNumber.set(step.stepNumber, receiptId)
      receiptIdsByStep.set(step as StepResult<ToolSet>, receiptId)
      if (recordedSteps.has(step.stepNumber)) return
      unsavedSteps.set(step.stepNumber, step)
      if (replacesAnswer(step)) await ports.recordModelStep(forDelivery(step), receiptId, { replacesAnswer: true })
      else await ports.recordModelStep(forDelivery(step), receiptId)
      unsavedSteps.delete(step.stepNumber)
      recordedSteps.add(step.stepNumber)
      settledSteps.push(step)
    }
    const saveUnsavedSteps = async () => {
      for (const step of [...unsavedSteps.values()]) {
        await saveObservedUsage({
          runId: acquisition.initial.runId,
          receiptId: receiptByStepNumber.get(step.stepNumber)!,
          owner: { workflowRunId: executionOwner, executionGeneration },
          read: ports.read,
          save: () => recordModelStep(step),
          pause: async milliseconds => { await ports.pause?.(milliseconds) },
        })
      }
    }
    const agent = new WorkflowAgent({
      model: createModel(input.model),
      instructions,
      tools,
      ...input.settings,
      maxRetries: 0,
      stopWhen: [isLoopFinished(), ({ steps: currentSteps }) => {
        // The SDK checks stop conditions before onStepEnd updates our counters.
        const currentStep = currentSteps.at(-1)
        if (!checking && publicProgressEnabled && !commentaryInvocation && currentStep?.toolCalls.length
          && !stripTextualToolCalls(currentStep.text ?? '', toolNames).trim()
          && (unexplainedToolFailure || silentToolBatches + 1 >= HARNESS_SILENT_TOOL_BATCHES)) publicProgressDue = true
        const progress = harnessProgressFingerprint(observedState)
        stagnantCalls = progress === previous ? stagnantCalls + 1 : 0
        previous = progress
        return commentaryInvocation || (publicProgressEnabled && publicProgressDue)
          || observedState.status !== 'running' || onlyChildrenRemain(observedState) || stagnantCalls >= 3 || joinRolledOver
          || modelCall - segmentModelCallStart >= 32 || Date.now() - segmentStartedAt >= 60 * 60 * 1000
      }],
      prepareStep: async ({ messages: prompt }) => {
        await saveUnsavedSteps()
        // This boundary includes completed tools, but none of the next call's partial output.
        recoveryMessages = withoutHarnessStateMessages(prompt.filter(message => message.role !== 'system'))
        recoverySteps = [...settledSteps]
        toolsStartedSinceBoundary = 0
        toolNamesStartedSinceBoundary = []
        // Preparing the call refreshes authority and renews the lease, and dispatch does both again right before the
        // provider request. These boundaries only re-read the run's status and deadline.
        let current = await authorizeModelBoundary(await ports.read(), ports, `budget:${segment}:${modelCall}`)
        modelCall = firstUnsettledModelCall(current, modelCall)
        const assignmentIssues = await ports.readAssignmentIssues?.() ?? []
        const instructionContext = {
          instructions,
          publicProgress: commentaryInvocation,
          continuation: segment > 0,
          truncatedResponse,
          assignmentIssues,
          ...(preCheckAnswer ? { completionCheckActive: true } : {}),
          finalAnswerRequired: !preCheckAnswer && !assignmentIssues.length && (finalAnswerRequired || (current.plan.length > 0 && harnessCompletionIssues(current).length === 0)),
          ...(stagnantSegments >= STAGNATION_RECOVERY_START
            ? { stagnationRecoveryAttempt: stagnantSegments - STAGNATION_RECOVERY_START + 1 } : {}),
        }
        const receiptId = `model:${modelCall}`
        preparedReceiptId = receiptId
        const upstream = stickyGatewayUpstream(input.model.modelId, [...deliverySteps, ...settledSteps])
        const settings = upstream ? withGatewayUpstream(input.settings ?? {}, upstream) : input.settings ?? {}
        const prepared = await ports.prepareModel({ receiptId, state: current, messages: prompt, instructionContext,
          toolNames: Object.keys(tools), toolDefinitions, settings })
        assertPreparedModelAuthority(prepared, input.model.credentialOwnerId)
        current = await authorizeModelBoundary(await ports.read(), ports, `budget:${segment}:${modelCall}`)
        // During the completion check the model needs its work tools to re-test and fix.
        const complete = !preCheckAnswer && !assignmentIssues.length && harnessCompletionIssues(current).length === 0 && current.plan.length > 0
        current = await ports.apply(`reserve:${receiptId}`, { type: 'reserve_model', id: receiptId, maxCostMicros: 0 })
        observedState = current
        const activeTools = activeModelTools(current, prepared.activeToolNames, tools, controls, complete)
        const pendingAnswerControls = complete && activeTools.length > 0
        const stepTools = commentaryInvocation ? [] : activeTools
        const dispatchModel = withStableToolCatalog(prepared.model, stepTools, () => {
          // Build this from current authority, even when the step itself may not call tools.
          const catalogNames = new Set(activeModelTools(current, prepared.activeToolNames, tools, controls, false))
          return toolDefinitions.filter(tool => catalogNames.has(tool.name))
        }, isolated)
        return {
          system: prepared.instructions ?? buildHarnessStepInstructions(current, instructionContext),
          messages: prepared.messages.filter(message => message.role !== 'system'),
          ...prepared.settings,
          activeTools: stepTools,
          ...(pendingAnswerControls ? { toolChoice: 'auto' as const } : {}),
          ...(!commentaryInvocation && activeTools.length ? {} : { toolChoice: 'none' as const }),
          ...(dispatchModel ? { model: createModel(checking ? { ...dispatchModel, completionCheckActive: true } : dispatchModel) } : {}),
        }
      },
      onStepEnd: async step => {
        if (commentaryInvocation) {
          commentaryText = stripTextualToolCalls(step.text ?? '', toolNames).trim()
          if (step.toolCalls.length) commentaryAttemptedTool = true
        } else if (publicProgressEnabled && !checking) {
          const publicText = stripTextualToolCalls(step.text ?? '', toolNames).trim()
          if (step.toolCalls.length) {
            silentToolBatches = publicText ? 0 : silentToolBatches + 1
            if (!publicText && (unexplainedToolFailure || silentToolBatches >= HARNESS_SILENT_TOOL_BATCHES)) {
              publicProgressDue = true
            }
          } else if (publicText) {
            silentToolBatches = 0
          }
          unexplainedToolFailure = failedToolResultObserved || (unexplainedToolFailure && !publicText)
          failedToolResultObserved = false
        }
        await recordModelStep(step)
      },
      onToolExecutionEnd: async event => {
        if (commentaryInvocation) {
          commentaryAttemptedTool = true
          // No work can execute in this phase. A provider ignoring toolChoice
          // must not create work evidence or enter an approval wait.
          return
        }
        if (!controls.has(event.toolCall.toolName)) {
          await ports.recordToolResult(event)
          captureObservedToolOutcome(event, executionOutcomes)
          const output = event.output as { success?: unknown; isError?: unknown } | undefined
          if (!event.success || event.error !== undefined || output?.success === false || output?.isError === true) {
            failedToolResultObserved = true
          }
        }
        observedState = await ports.read()
      },
      onEnd: async result => {
        // WorkflowAgent returns approval-paused steps before its iterator's
        // onStepEnd callback. Model usage is already known and must settle
        // before suspension or another preparation/compaction reservation.
        for (const step of result.steps) await recordModelStep(step)
        invocationSteps = result.steps
        invocationMessages = result.messages
      },
    })

    let pending: HarnessApprovalRequest[] = []
    const invocationResult = await resumeAfterInternalFault(() => runHarnessModelInvocation(
      async () => {
        try {
          return await agent.stream({ messages })
        } finally {
          await saveUnsavedSteps()
        }
      },
      () => ({ messages: recoveryMessages, steps: recoverySteps, preparedReceiptId, modelCall }),
      unresolvedApprovalCalls,
      ports.recoverModelFailure,
      async receiptId => {
        const paused = await ports.read()
        return confirmedModelPause(paused, receiptId, executionOwner, executionGeneration)
      },
      async () => {
        const blocked = await ports.read()
        return blocked.workflowRunId === executionOwner
          && (blocked.executionGeneration ?? 0) === executionGeneration
          && blocked.status === 'waiting_for_input' && blocked.blocker?.kind === 'stuck'
      },
    ), async error => {
      const resumedModelCall = await settleInternalFault(error, ports, {
        executionOwner, executionGeneration, modelCall, toolsStarted: toolsStartedSinceBoundary, resumes: internalFaultResumes,
      })
      if (resumedModelCall === null) return null
      internalFaultResumes++
      if (toolNamesStartedSinceBoundary.length) interruptionNote = interruptedStepNote(toolNamesStartedSinceBoundary)
      return { messages: recoveryMessages, steps: recoverySteps, preparedReceiptId, modelCall: resumedModelCall, pending: [], recovered: true }
    })
    // The replay pause grows only while faults keep coming; a call that went through starts it over.
    if (!invocationResult.recovered) internalFaultResumes = 0
    invocationMessages = invocationResult.messages
    invocationSteps = invocationResult.steps
    preparedReceiptId = invocationResult.preparedReceiptId
    modelCall = invocationResult.modelCall
    pending = invocationResult.pending
    publicProgressActive = false
    const lastStep = invocationSteps.at(-1)
    if (await shouldRecoverModelInvocation(invocationResult.recovered, lastStep, preparedReceiptId, ports)) {
      messages = withRecoveryNotes(recoveryMessages, interruptionNote, (await ports.read()).modelRecovery?.attempt ?? 0)
      interruptionNote = undefined
      stepReceiptIds.push(...recoverySteps.map(step => receiptIdsByStep.get(step)))
      deliver(recoverySteps)
      continue
    }
    // WorkflowAgent returns its system prompt in history. Rebuild it exclusively
    // from trusted instructions and current durable state on every invocation.
    messages = withCutOffResponse(withoutHarnessStateMessages(invocationMessages.filter(message => message.role !== 'system')), invocationSteps.at(-1))
    stepReceiptIds.push(...invocationSteps.map(step => receiptByStepNumber.get(step.stepNumber)))
    deliver(invocationSteps)
    const updatedState = await ports.read()
    const finishReason = invocationSteps.at(-1)?.finishReason
    if (await terminateOnProviderFailure(updatedState, finishReason, ports, segment)) {
      if (commentaryInvocation) publicProgressDue = true
      continue
    }
    truncatedResponse = finishReason === 'length'
    if (updatedState.status !== 'running') continue
    if (commentaryInvocation) {
      if (commentaryAttemptedTool || !commentaryText) {
        // A presentation-only response cannot abort otherwise valid work.
        // Its known usage is settled; discard malformed model history, and
        // resume the existing task without executing or approving its calls.
        messages = recoveryMessages
      }
      silentToolBatches = 0
      unexplainedToolFailure = false
      finalAnswerRequired = false
      truncatedResponse = false
      if (messages.at(-1)?.role === 'assistant') {
        messages = [...messages, { role: 'user', content: 'Continue with the task now that the progress update is posted. Only work shown in tool results has been done; do not repeat it.' }]
      }
      continue
    }
    if (pending.length) {
      pendingApproval = { requests: pending, segment }
      continue
    }
    const workToolCalls = deliverySteps.reduce((count, step) =>
      count + (step.toolCalls ?? []).filter(item => !controls.has(item.toolName)).length, 0)
    const continuation = await finishOrCheckpointInvocation(
      updatedState, ports, segment, before, invocationSteps,
      toolNames, truncatedResponse, stagnantSegments,
      input.completionCheck === true && !completionCheckDone && workToolCalls >= HARNESS_COMPLETION_CHECK_MIN_TOOL_CALLS,
      preCheckAnswer,
    )
    if (continuation.kind === 'completion_check') {
      publicProgressDue = false
      completionCheckDone = true
      preCheckAnswer = continuation.answer
      messages = [...messages, { role: 'user', content: HARNESS_COMPLETION_CHECK_MESSAGE }]
      continue
    }
    if (continuation.kind === 'finished') {
      return withObservedToolOutcomes({ outcome: 'finished', snapshot: continuation.snapshot, messages, steps: deliverySteps, stepReceiptIds }, executionOutcomes, authenticatedDenials)
    }
    stagnantSegments = continuation.stagnantSegments
    finalAnswerRequired = continuation.finalAnswerRequired
    // A continuation is a new turn, not an assistant prefill. Some providers
    // reject assistant-tailed prompts, including after verification feedback.
    if (messages.at(-1)?.role === 'assistant') {
      messages = [...messages, { role: 'user', content: truncatedResponse
        ? HARNESS_CUT_OFF_CONTINUATION_MESSAGE
        : 'Continue the existing task from its current state. Do not repeat completed actions or text you already wrote.' }]
    }
  }
}
