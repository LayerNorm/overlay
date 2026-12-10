import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import {
  runPlanUpdateSchema,
  type RunPlanUpdate,
  RUN_QUESTION_TOOL,
  RUN_QUESTION_TOOL_DESCRIPTION,
  runQuestionsIssue,
  runQuestionToolInputSchema,
  type RunPlanItem,
} from '@layernorm/overlay-agent-bridge-protocol'

/**
 * Questions and plans in private threads. The names, inputs and results match the cloud harness's control tools, so
 * the page hides their rows and shows the same question panel and plan.
 */

/** Overlay Desktop looks for this in the bundled host before it offers questions to the page. */
export const PRIVATE_QUESTIONS_FEATURE = 'overlay-private-thread-questions'

const stepId = z.string().trim().min(1).max(256)

/** The thread's plan. It is saved with the thread, so it outlives compaction, later turns and restarts. */
export class PrivatePlan {
  constructor(private steps: RunPlanItem[], private readonly save: (steps: readonly RunPlanItem[]) => void) {}

  set(steps: readonly Pick<RunPlanItem, 'id' | 'title'>[]): RunPlanItem[] {
    const before = new Map(this.steps.map(step => [step.id, step]))
    // After a finished plan, a reused ID with another title means this is a new plan, so nothing in it is done yet.
    const fresh = this.finished && steps.some(({ id, title }) => before.has(id) && before.get(id)!.title !== title)
    this.steps = steps.map(({ id, title }) => ({ id, title, status: fresh ? 'pending' : before.get(id)?.status ?? 'pending' }))
    this.save(this.steps)
    return this.steps
  }

  update(id: string, status: RunPlanItem['status']): RunPlanItem | null {
    const { failedStepId } = this.updateMany([{ id, status }])
    return failedStepId ? null : this.steps.find(candidate => candidate.id === id) ?? null
  }

  updateMany(updates: readonly RunPlanUpdate[]) {
    const steps = this.steps.slice()
    const applied: Array<Pick<RunPlanItem, 'id' | 'status'>> = []
    let failedStepId: string | undefined
    for (const { id, status } of updates) {
      const index = steps.findIndex(step => step.id === id)
      if (index === -1) {
        failedStepId = id
        break
      }
      steps[index] = { ...steps[index]!, status }
      applied.push({ id, status })
    }
    if (applied.length) {
      this.save(steps)
      this.steps = steps
    }
    return { applied, failedStepId }
  }

  private get finished(): boolean {
    return this.steps.every(step => step.status === 'done' || step.status === 'skipped')
  }

  get current(): RunPlanItem[] { return this.steps }

  /** The pending plan supplied to the model outside the saved conversation. */
  note(): string {
    if (this.finished) return ''
    return JSON.stringify(this.steps)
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
      description: 'Update a step by ID or use updates to apply several justified changes in order. Mark work done only after it is complete.',
      inputSchema: runPlanUpdateSchema,
      execute: async ({ updates, id, status }) => {
        if (updates) {
          const { applied, failedStepId } = plan.updateMany(updates)
          return failedStepId
            ? { success: false, applied, failedStepId, error: 'There is no step with that ID.', plan: plan.current }
            : { success: true, applied, plan: plan.current }
        }
        if (!id || !status) return { success: false, error: 'Pass a step ID and status.' }
        const step = plan.update(id, status)
        return step
          ? { step, plan: plan.current }
          : { success: false, error: 'There is no step with that ID.', currentStepIds: plan.current.map(item => item.id) }
      },
    }),
  }
  if (options.questions) {
    // No execute: the turn ends here, and the person's answer becomes the result (answerReply).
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
