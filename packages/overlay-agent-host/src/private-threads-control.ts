import { tool, type ToolSet, type UIMessageChunk } from 'ai'
import { z } from 'zod'
import {
  readRunAnswer,
  RUN_PLAN_STATUSES,
  RUN_QUESTION_TOOL,
  RUN_QUESTION_TOOL_DESCRIPTION,
  runPlanFromParts,
  runQuestionsIssue,
  runQuestionToolInputSchema,
  type RunPlanItem,
} from '@layernorm/overlay-agent-bridge-protocol'
import type { PrivateUIMessage } from './private-threads-protocol.js'

/**
 * Questions and plans in private threads. The names, inputs and results match the cloud harness's control tools, so
 * the page hides their rows and shows the same question panel and plan.
 */

/** Overlay Desktop looks for this in the bundled host before it offers questions to the page. */
export const PRIVATE_QUESTIONS_FEATURE = 'overlay-private-thread-questions'

const QUESTION_PART = `tool-${RUN_QUESTION_TOOL}`
const stepId = z.string().trim().min(1).max(256)

type ToolPart = {
  type: string
  toolCallId: string
  state: string
  input?: unknown
  output?: unknown
  approval?: { id: string; approved?: boolean; reason?: string }
}

/** The thread's plan. It is read from the saved transcript, so it outlives compaction, later turns and restarts. */
export class PrivatePlan {
  private steps: RunPlanItem[]

  constructor(messages: readonly PrivateUIMessage[]) {
    this.steps = []
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index]!
      const plan = message.role === 'assistant' ? runPlanFromParts(message.parts) : null
      if (plan) { this.steps = plan; break }
    }
  }

  set(steps: readonly Pick<RunPlanItem, 'id' | 'title'>[]): RunPlanItem[] {
    const before = new Map(this.steps.map(step => [step.id, step.status]))
    this.steps = steps.map(({ id, title }) => ({ id, title, status: before.get(id) ?? 'pending' }))
    return this.steps
  }

  update(id: string, status: RunPlanItem['status']): RunPlanItem | null {
    const step = this.steps.find(candidate => candidate.id === id)
    if (!step) return null
    this.steps = this.steps.map(candidate => candidate.id === id ? { ...candidate, status } : candidate)
    return { ...step, status }
  }

  get current(): RunPlanItem[] { return this.steps }

  /** Added to the instructions when older messages were summarized, because they no longer show the plan. */
  note(): string {
    if (!this.steps.some(step => step.status !== 'done' && step.status !== 'skipped')) return ''
    return 'Your plan when the earlier messages were summarized. Plan results in later messages are newer:\n'
      + JSON.stringify(this.steps)
  }
}

export function privateControlTools(options: { plan: PrivatePlan; questions: boolean }): ToolSet {
  const { plan } = options
  const tools: ToolSet = {
    harness_set_plan: tool({
      description: 'Create or revise a plan, only for a long task that needs structure. Simple questions and quick tasks need no plan. '
        + 'The person sees these steps as your progress, so write short, plain titles. Keep existing IDs and skip steps that no longer apply.',
      inputSchema: z.object({
        steps: z.array(z.object({ id: stepId, title: z.string().trim().min(1).max(500) })).min(1).max(128),
      }),
      execute: async ({ steps }) => new Set(steps.map(step => step.id)).size < steps.length
        ? { success: false, error: 'Each step needs its own ID.' }
        : { plan: plan.set(steps) },
    }),
    harness_update_step: tool({
      description: 'Update an existing plan step by its ID: running when you start it, done when finished.',
      inputSchema: z.object({ id: stepId, status: z.enum(RUN_PLAN_STATUSES) }),
      execute: async ({ id, status }) => {
        const step = plan.update(id, status)
        return step
          ? { step, plan: plan.current }
          : { success: false, error: 'There is no step with that ID.', currentStepIds: plan.current.map(item => item.id) }
      },
    }),
  }
  if (options.questions) {
    // No execute: the turn ends here, and the person's answer becomes the result (settlePrivateMessages).
    tools[RUN_QUESTION_TOOL] = tool({
      description: RUN_QUESTION_TOOL_DESCRIPTION,
      inputSchema: runQuestionToolInputSchema.superRefine(({ questions }, context) => {
        const issue = runQuestionsIssue(questions)
        if (issue) context.addIssue({ code: 'custom', message: issue, path: ['questions'] })
      }),
    })
  }
  return tools
}

function toolPart(part: unknown): ToolPart | null {
  const candidate = part as Partial<ToolPart>
  return (candidate.type?.startsWith('tool-') || candidate.type === 'dynamic-tool')
    && typeof candidate.toolCallId === 'string' && typeof candidate.state === 'string' ? candidate as ToolPart : null
}

function waits(part: ToolPart): boolean {
  return part.state === 'approval-requested' || (part.type === QUESTION_PART && part.state === 'input-available')
}

/** Whether the latest reply waits for the person: an approval or a question. */
export function waitsForPerson(messages: readonly PrivateUIMessage[]): boolean {
  const last = messages.at(-1)
  return last?.role === 'assistant' && last.parts.some((part) => { const call = toolPart(part); return call !== null && waits(call) })
}

function callsById(message: PrivateUIMessage | undefined): Map<string, ToolPart> {
  return new Map((message?.parts ?? []).flatMap((part) => {
    const call = toolPart(part)
    return call ? [[call.toolCallId, call] as const] : []
  }))
}

const failed = (part: ToolPart, errorText: string) => {
  const { approval: _approval, output: _output, ...rest } = part
  void _approval
  void _output
  return { ...rest, state: 'output-error', errorText }
}

/** Every call needs a result before the next message, or the model call is refused. Say only what is known. */
function closed(part: ToolPart): unknown {
  if (part.type === QUESTION_PART) return failed(part, 'Not answered. The person sent a new message instead.')
  if (part.state === 'approval-requested') return failed(part, 'Not run. The person sent a new message instead of approving this.')
  if (part.state === 'approval-responded' && part.approval?.approved === false) return failed(part, 'Not run. The person denied this.')
  return failed(part, 'The turn ended before this finished, so it may or may not have taken effect. Check before repeating it.')
}

const UNFINISHED = new Set(['input-available', 'approval-requested', 'approval-responded'])

/** The page's approval answer or question answer for a call this computer saved as waiting. Null when there is none. */
function answered(saved: ToolPart, given: ToolPart | undefined): unknown {
  if (!given || given.type !== saved.type) return null
  if (saved.type === QUESTION_PART) {
    const output = given.state === 'output-available' ? readRunAnswer(given.output) : null
    return output && { ...saved, state: 'output-available', output }
  }
  const approved = given.approval?.approved
  if (given.state !== 'approval-responded' || given.approval?.id !== saved.approval?.id || typeof approved !== 'boolean') return null
  return { ...saved, state: 'approval-responded', approval: { ...saved.approval, approved } }
}

/** A waiting reply's images are dropped from disk but still needed by the turn that continues it. */
function withImage(saved: ToolPart, given: ToolPart | undefined): unknown {
  if (saved.type !== 'tool-computer_screenshot' && saved.type !== 'tool-computer_view_image') return saved
  const image = (given?.output as { imageBase64?: unknown } | undefined)?.imageBase64
  return saved.state === 'output-available' && typeof image === 'string'
    ? { ...saved, output: { ...saved.output as object, imageBase64: image } } : saved
}

/**
 * The page sends the whole transcript, so what it says about waiting calls is checked against the saved one:
 * - A reply continues only from its saved copy. The page adds nothing but an answer to each call that waits there.
 *   A question accepts only an answer and an approval only a decision, and every one needs its own.
 * - Question results anywhere else come from the saved transcript.
 * - Calls a new message passed by are closed, so the thread keeps working.
 */
export function settlePrivateMessages(saved: readonly PrivateUIMessage[], incoming: readonly PrivateUIMessage[]): PrivateUIMessage[] {
  const savedLast = saved.at(-1)

  return incoming.map((message, index) => {
    if (message.role !== 'assistant') return message
    if (index === incoming.length - 1) return continued(savedLast, message)
    // Some providers reuse call IDs in later replies, so a question is looked up in its own reply.
    const savedCalls = callsById(saved[index])
    const parts = message.parts.map((part) => {
      const call = toolPart(part)
      if (!call) return part
      if (call.type !== QUESTION_PART) return UNFINISHED.has(call.state) ? closed(call) : part
      const original = savedCalls.get(call.toolCallId)
      if (original?.type !== QUESTION_PART) return call.state === 'output-available' || UNFINISHED.has(call.state) ? closed(call) : part
      if (!waits(original)) return original
      // The person answered, but the answer could not be sent before this message.
      return (index === saved.length - 1 ? answered(original, call) : null) ?? closed(original)
    })
    return { ...message, parts } as PrivateUIMessage
  })
}

function continued(saved: PrivateUIMessage | undefined, message: PrivateUIMessage): PrivateUIMessage {
  if (!saved || !waitsForPerson([saved])) throw new Error('This reply is not waiting for an answer. Send a message to continue.')
  const given = callsById(message)
  const parts = saved.parts.map((part) => {
    const call = toolPart(part)
    if (!call) return part
    if (!waits(call)) return withImage(call, given.get(call.toolCallId))
    const answer = answered(call, given.get(call.toolCallId))
    if (!answer) throw new Error('Answer every question and request in this reply first.')
    return answer
  })
  return { ...message, parts } as PrivateUIMessage
}

/**
 * Stops a turn that would run forever, and says so in the reply. The check runs only when the agent would have kept
 * going, so a turn that finishes on its last step gets no notice.
 */
export function createStepLimit(maxSteps: number) {
  let reached = false
  return {
    stopWhen: ({ steps }: { steps: readonly unknown[] }) => (reached = steps.length >= maxSteps),
    /** Adds the notice as its own step, so it never follows tool calls in one model message. */
    withNotice: () => new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        if (chunk.type === 'finish' && reached) {
          const id = 'step-limit'
          controller.enqueue({ type: 'start-step' })
          controller.enqueue({ type: 'text-start', id })
          controller.enqueue({ type: 'text-delta', id, delta: `Paused after ${maxSteps} steps in one turn. The work may not be finished. Send a message to continue.` })
          controller.enqueue({ type: 'text-end', id })
          controller.enqueue({ type: 'finish-step' })
        }
        controller.enqueue(chunk)
      },
    }),
  }
}
