import { tool } from 'ai'
import { z } from 'zod'
import { HarnessPlanValidationError, type HarnessSnapshot } from '@overlay/agent-runtime/harness-state'
import {
  runPlanUpdateSchema, type RunPlanUpdate,
  RUN_WAIT_DESCRIPTION, RUN_WAIT_MAX_SECONDS, RUN_WAIT_TOOL, runWaitFields, waitForRun, type RunJobStatus,
  encodeRunQuestions, RUN_QUESTION_TOOL_DESCRIPTION, runQuestionsIssue, runQuestionToolInputSchema,
} from '@layernorm/overlay-agent-bridge-protocol'
import type { HarnessArtifactReadResult, HarnessExecutionPorts, HarnessJob } from './ports'
import { HARNESS_STEP_VALIDATION, isHarnessStepValidation } from './step-validation'

const id = z.string().min(1).max(256)
const childReadInput = z.object({ childRunId: id.optional(), assignmentId: id.optional() })
  .refine(input => Boolean(input.childRunId) !== Boolean(input.assignmentId), 'Pass exactly one of childRunId or assignmentId.')

async function resolveChildRead(ports: HarnessExecutionPorts, input: z.infer<typeof childReadInput>) {
  if (Boolean(input.childRunId) === Boolean(input.assignmentId)) return { feedback: {
    success: false, error: 'Pass exactly one of childRunId or assignmentId.', hint: 'Use assignmentId when recovering an assignment without its child handle.',
  } }
  if (input.childRunId) return { childRunId: input.childRunId }
  const assignment = await ports.readAssignmentChild?.(input.assignmentId!)
  if (!assignment) return { feedback: { success: false, error: 'Assignment is unavailable to this run.', hint: 'Use an assignmentId from your authorized assignment obligations.' } }
  if (assignment.childRunId) return { childRunId: assignment.childRunId }
  if (assignment.launchPending) return { feedback: { status: 'launch_pending', ...assignment,
    hint: 'Read again shortly using assignmentId. Launch is pending; this does not mean no child will launch. Do not guess a child ID.' } }
  return { feedback: { status: 'launch_unavailable', ...assignment, hint: 'No child is bound and launch is not pending. Review the assignment before resolving it.' } }
}

function artifactIdentity(metadata: HarnessArtifactReadResult['metadata']): string {
  const resource = metadata.resource
    ? `; resource ${metadata.resource.id}${metadata.resource.revision ? ` revision ${metadata.resource.revision}` : ''}${metadata.resource.operation ? ` operation ${metadata.resource.operation}` : ''}${metadata.resource.page ? ` page ${metadata.resource.page}` : ''}`
    : ''
  return `artifact ${metadata.artifactId}; ${metadata.toolName} call ${metadata.toolCallId}${resource}`
}

function rejectedStepUpdate(error: string, state: HarnessSnapshot, stepId: string) {
  if (error === HARNESS_STEP_VALIDATION.unknownStep) {
    return { success: false, error, currentStepIds: state.plan.map(step => step.id), hint: state.plan.length
      ? 'Use an existing step ID, or revise the plan with harness_set_plan before updating it.'
      : 'There is no plan to update. Continue the requested work or answer directly if it is complete. Create a plan only if the remaining work needs one.' }
  }
  if (error !== HARNESS_STEP_VALIDATION.dependencies) return { success: false, error }
  const step = state.plan.find(candidate => candidate.id === stepId)
  const pendingDependencyIds = step?.dependsOn.filter(dependencyId => {
    const dependency = state.plan.find(candidate => candidate.id === dependencyId)
    return !dependency || !['done', 'skipped'].includes(dependency.status)
  }) ?? []
  return { success: false, error, pendingDependencyIds, hint: 'Complete or skip these steps first.' }
}

/** Only a run that may use terminal sessions can check on one. */
async function readHarnessJob(ports: HarnessExecutionPorts, job: HarnessJob): Promise<RunJobStatus> {
  if (!ports.readJob || !(await ports.read()).policy.allowedToolIds.includes('computer_terminal')) {
    return { state: 'not_found', message: 'Terminal sessions are not available in this run.' }
  }
  return await ports.readJob(job)
}

async function updateHarnessStep(ports: HarnessExecutionPorts, operationId: string, input: RunPlanUpdate) {
  let state: HarnessSnapshot
  try {
    state = await ports.apply(operationId, { type: 'transition_step', ...input })
  } catch (error) {
    if (!(error instanceof Error) || !isHarnessStepValidation(error.message)) throw error
    return rejectedStepUpdate(error.message, await ports.read(), input.id)
  }
  return { planRevision: state.planRevision, step: state.plan.find(step => step.id === input.id) }
}

export function createHarnessControlTools(ports: HarnessExecutionPorts) {
  return {
    [RUN_WAIT_TOOL]: tool({
      description: `${RUN_WAIT_DESCRIPTION} A cloud Computer stays on, and is charged for, while this run waits.`,
      inputSchema: z.object({
        seconds: z.number().int().min(5).max(RUN_WAIT_MAX_SECONDS).describe(runWaitFields.seconds.description!),
        terminalId: z.string().regex(/^t-[0-9a-f]{12}$/).optional().describe(runWaitFields.terminalId.description!),
        target: z.enum(['cloud', 'local']).optional().describe('The computer the session runs on, if you named one when you started it'),
      }),
      execute: async (input) => {
        const pause = ports.pause
        if (!pause) return { success: false, error: 'This run cannot wait. Check again later instead.' }
        return await waitForRun(input, {
          now: () => Date.now(),
          pause,
          keepGoing: async () => {
            // Also checks access again, so a run that lost it stops here instead of waiting on.
            await ports.renewLease()
            const state = await ports.read()
            return state.status === 'running' && (state.policy.taskDeadlineAt === undefined || Date.now() < state.policy.taskDeadlineAt)
          },
          job: terminalId => readHarnessJob(ports, { terminalId, ...(input.target ? { target: input.target } : {}) }),
        })
      },
    }),
    harness_set_plan: tool({
      description: 'Create or revise a plan for a long task that needs structure. The person sees these steps as your progress, so write short, plain titles. Keep existing IDs and skip steps that no longer apply.',
      inputSchema: z.object({ steps: z.array(z.object({
        id,
        title: z.string().min(1).max(500),
        dependsOn: z.array(id).max(128).optional(),
      })).min(1).max(128) }),
      execute: async ({ steps }, { toolCallId }) => {
        const normalizedSteps = steps.map(step => ({
          id: step.id,
          title: step.title,
          dependsOn: step.dependsOn ?? [],
          acceptanceCriteria: [step.title],
          requiresVerification: false,
        }))
        let state: HarnessSnapshot
        try {
          state = await ports.apply(`control:${toolCallId}`, { type: 'replace_plan', steps: normalizedSteps })
        } catch (error) {
          if (error instanceof HarnessPlanValidationError) {
            return {
              success: false,
              code: 'tool_validation_failure',
              error: error.message,
              hint: 'Correct the plan and retry. Keep existing step IDs.',
            }
          }
          throw error
        }
        return { planRevision: state.planRevision, plan: state.plan }
      },
    }),
    harness_update_step: tool({
      description: 'Update a plan step by ID. Mark it running when you start it and done after you finish. '
        + 'Pass updates to group multiple justified changes in order. If one fails, earlier changes stay applied.',
      inputSchema: runPlanUpdateSchema,
      execute: async ({ updates, ...input }, { toolCallId }) => {
        if (!updates) {
          if (input.id === undefined || input.status === undefined) throw new Error('Pass a step ID and status.')
          return updateHarnessStep(ports, `control:${toolCallId}`, { ...input, id: input.id, status: input.status })
        }
        const applied = []
        for (const [index, update] of updates.entries()) {
          const result = await updateHarnessStep(ports, `control:${toolCallId}:${index}`, update)
          if ('error' in result) return { success: false, applied, failedStepId: update.id, failure: result }
          applied.push({ id: update.id, status: update.status })
        }
        return { success: true, applied }
      },
    }),
    harness_read_evidence: tool({
      description: 'Read a persisted observation by evidence ID, or list a bounded chronological page of observation IDs and outcomes. Omitted or truncated content is not proof of absence.',
      inputSchema: z.object({
        evidenceId: z.string().min(1).max(512).optional(),
        cursor: z.string().max(512).optional(),
        limit: z.number().int().min(1).max(32).optional(),
      }),
      execute: async ({ evidenceId, cursor, limit }) => ports.readEvidence(evidenceId ?? '', cursor, limit),
    }),
    harness_read_artifact: tool({
      description: 'Reopen a private tool-result artifact using a bounded text range or a selected media-part index. Access is reauthorized against the original source tool. ',
      inputSchema: z.object({
        artifactId: z.string().min(67).max(67).regex(/^ha_[a-f0-9]{64}$/),
        start: z.number().int().nonnegative().optional(),
        end: z.number().int().nonnegative().optional(),
        mediaPart: z.number().int().nonnegative().optional(),
      }).strict().refine(input => {
        if (input.mediaPart !== undefined) return input.start === undefined && input.end === undefined
        return input.end === undefined || input.start === undefined || input.end >= input.start
      }),
      execute: async (input, { toolCallId }) => {
        if (!ports.readArtifact) throw new Error('Harness artifact reads are unavailable.')
        const output = await ports.readArtifact(input)
        const selection = output.kind === 'text'
          ? `Incomplete text excerpt, range ${input.start ?? 0}:${input.end ?? 'bounded default'}:\n${output.text.slice(0, 1_200)}`
          : `Opened media part ${output.metadata.mediaPart} of ${output.metadata.mediaPartCount} (${output.mediaType}); no semantic content is certified by this observation.`
        await ports.apply(`artifact-read:${toolCallId}`, { type: 'record_evidence', evidence: {
          id: `tool:${toolCallId}`, kind: 'tool_result', source: 'harness_read_artifact',
          resource: output.metadata.resource,
          summary: `${artifactIdentity(output.metadata)}\n${selection}`.slice(0, 2_000),
          verdict: 'observed', createdAt: Date.now(),
        } })
        return output
      },
      toModelOutput: ({ output }) => output.kind === 'media'
        ? {
            type: 'content',
            value: [
              { type: 'text', text: `[Incomplete media selection; ${artifactIdentity(output.metadata)}; selected part ${output.metadata.mediaPart} of ${output.metadata.mediaPartCount}.]` },
              { type: 'file', data: { type: 'data', data: output.data }, mediaType: output.mediaType },
            ],
          }
        : { type: 'text', value: `[Incomplete artifact excerpt; ${artifactIdentity(output.metadata)}]\n${output.text}` },
    }),
    harness_report_blocker: tool({
      description: RUN_QUESTION_TOOL_DESCRIPTION,
      inputSchema: runQuestionToolInputSchema,
      execute: async ({ questions }, { toolCallId }) => {
        const issue = runQuestionsIssue(questions)
        if (issue) return { success: false, error: issue }
        const state = await ports.apply(`control:${toolCallId}`, {
          type: 'block', blocker: { kind: 'input', question: encodeRunQuestions(questions) },
        })
        return { status: state.status, questions }
      },
    }),
    harness_delegate: tool({
      description: 'Start a temporary agent for an independent ready plan step. It runs durably on your model, paid like this run from the same workspace budget, and is not saved as an agent. Give it a short name and role so the person can follow it. Grant only the tools it needs. It receives a brief, not the parent transcript.',
      inputSchema: z.object({
        stepId: id,
        name: z.string().min(1).max(40).optional().describe('A short name for the temporary agent, like "Review checker".'),
        role: z.string().max(300).optional().describe('One sentence on what it does.'),
        goal: z.string().min(1).max(32_000),
        constraints: z.array(z.string().min(1).max(2_000)).max(31),
        allowedToolIds: z.array(id).max(512),
      }),
      execute: async (input, { toolCallId }) => {
        const child = await ports.delegate(input, toolCallId)
        if ('rejected' in child) {
          return {
            success: false,
            code: 'delegation_rejected',
            error: child.reason,
            hint: 'Fix the step or the granted tools and try again, or do this step yourself.',
          }
        }
        return child
      },
    }),
    harness_read_child: tool({
      description: 'Read an assignment by assignmentId, or join an admitted child by childRunId. Pass exactly one. Bound children wait durably while working; assignments awaiting launch return launch_pending so you can read again shortly. Start independent children before joining them.',
      inputSchema: childReadInput,
      execute: async (input, { toolCallId }) => {
        const resolved = await resolveChildRead(ports, input)
        if (resolved.feedback) return resolved.feedback
        const childRunId = resolved.childRunId!
        const parent = await ports.read()
        if (!parent.children.some(child => child.id === childRunId)) {
          return {
            success: false,
            code: 'unknown_child',
            error: 'This run did not delegate that child.',
            childRunIds: parent.children.map(child => child.id),
            hint: `Use a childRunId returned by harness_delegate (${parent.children.map(child => child.id).join(', ') || 'none yet'}), or use assignmentId from your assignment obligations. A missing child handle does not mean launch will not occur.`,
          }
        }
        let child = await ports.readChild(childRunId)
        if (child.parentRunId !== parent.runId || child.rootRunId !== parent.rootRunId) throw new Error('Invalid child lineage.')
        let assignment = await ports.readAssignmentResult?.(childRunId)
        if (!['completed', 'failed', 'cancelled'].includes(child.status) && !assignment?.blocker) {
          await ports.waitForChildren([childRunId])
          child = await ports.readChild(childRunId)
          if (child.parentRunId !== parent.runId || child.rootRunId !== parent.rootRunId) throw new Error('Invalid child lineage.')
          assignment = await ports.readAssignmentResult?.(childRunId)
        }
        const result = { status: assignment?.runStatus ?? child.status, summary: assignment?.summary ?? child.resultSummary ?? child.workingSummary,
          evidence: child.evidence, blocker: assignment?.blocker ?? child.blocker,
          ...(assignment ? { assignment, reply: assignment.reply, publicationPending: assignment.state === 'publication_pending' } : {}) }
        if (!['completed', 'failed', 'cancelled'].includes(child.status) && !assignment?.blocker) {
          return { ...result, hint: 'The child is still working. Nothing went wrong; read it again to keep waiting for its result.' }
        }
        if (assignment && assignment.state !== 'ready') return result
        if (result.status !== 'completed') return result
        await ports.apply(`settle-child:${child.runId}:${child.revision}`, { type: 'settle_child', childRunId })
        const evidenceRef = `child-result:${toolCallId}`
        await ports.apply(`control:${toolCallId}`, { type: 'record_evidence', evidence: {
          id: evidenceRef, kind: 'tool_result', source: `harness_read_child:${child.runId}`,
          summary: JSON.stringify({ childRunId: child.runId, status: child.status, summary: result.summary,
            evidenceRefs: child.evidence.map(evidence => evidence.id) }).slice(0, 2_000),
          verdict: 'observed', createdAt: Date.now(),
        } })
        return { ...result, evidenceRef }
      },
    }),
  }
}
