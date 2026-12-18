import { checkpointStore } from './checkpoint'
import { prepareHarnessContext, UNKNOWN_MODEL_CONTEXT_WINDOW } from '@/server/harness/prepare-context'
import { runArtifacts } from './artifacts'
import type { HarnessDelegation } from '@/server/harness/ports'
import { createHash } from 'node:crypto'
import * as state from '@overlay/agent-runtime/harness-state'
import type { HarnessOperation } from '@overlay/agent-runtime/harness-store'
import { captureHarnessModelUsage } from '@/server/harness/model-usage'
import type { HarnessExecutionPorts, HarnessRunnerCheckpoint } from '@/server/harness/ports'
import { harnessToolResultEvidence } from '@/server/harness/tool-evidence'

function applyOperation(
  snapshot: state.HarnessSnapshot,
  operation: HarnessOperation,
  now: number,
): state.HarnessSnapshot {
  switch (operation.type) {
    case 'claim_execution':
      return state.claimHarnessExecution(snapshot, operation.workflowRunId, now, operation.generation)
    case 'bind_model_dispatch':
      return state.bindHarnessModelDispatch(snapshot, operation.id, operation, now)
    case 'record_verification':
      return state.recordHarnessVerification(snapshot, operation.verification, now)
    case 'set_compaction':
      return state.setHarnessCompaction(snapshot, operation.compaction, now)
    case 'record_diagnostic':
      return state.recordHarnessDiagnostic(snapshot, operation.diagnostic, now)
    case 'pause_for_authorization':
      return state.pauseHarnessForAuthorization(snapshot, now)
    case 'wait_for_children':
      return state.waitForHarnessChildren(snapshot, now)
    case 'admit_child':
      return state.admitHarnessChild(snapshot, operation.child, now)
    case 'reserve_model':
      return state.reserveHarnessModel(snapshot, operation.id, operation.maxCostMicros, now)
    case 'record_receipt':
      return state.recordHarnessReceipt(snapshot, operation.receipt, now)
    case 'replace_plan':
      return state.replaceHarnessPlan(snapshot, operation.steps, now)
    case 'transition_step':
      return state.transitionHarnessStep(snapshot, operation, now)
    case 'record_evidence':
      return state.recordHarnessEvidence(snapshot, operation.evidence, now)
    case 'record_tool_failure':
      return snapshot
    case 'checkpoint':
      return state.checkpointHarness(
        snapshot,
        operation.summary,
        now,
        operation.purpose,
        operation.unverifiedNarrative,
      )
    case 'block':
      return state.blockHarness(
        operation.diagnostic ? state.recordHarnessDiagnostic(snapshot, operation.diagnostic, now) : snapshot,
        operation.blocker,
        now,
      )
    case 'resume':
      return state.resumeHarness(snapshot, now)
    case 'finish':
      return state.finishHarness(snapshot, now, operation.resultSummary)
    case 'terminate':
      return state.terminateHarness(snapshot, operation.status, operation.reason, now, operation.diagnostic)
    default:
      throw new Error(`Unsupported benchmark state operation: ${operation.type}`)
  }
}

export function benchmarkState(input: {
  directory?: string
  identity?: string
  parent?: state.HarnessSnapshot
  runId?: string
  constraints?: string[]
  ask?: (question: string) => Promise<string>
  summarize?: (options: { prompt: string; targetSummaryTokens: number }) => Promise<string>
  contextWindow?: number
  child?: (request: HarnessDelegation, id: string, parent: state.HarnessSnapshot) => Promise<state.HarnessSnapshot>
  goal: string
  toolNames: string[]
  modelId: string
  deadlineAt: number
  trace: (event: Record<string, unknown>) => void
}) {
  const runId = input.runId ?? 'harbor-trial'
  const store = input.directory
    ? checkpointStore(input.directory, [runId, input.goal, input.toolNames, input.modelId, input.identity])
    : undefined
  const saved = store?.claim()
  const children = new Map<string, state.HarnessSnapshot>(saved?.children)
  const contextWindow = input.contextWindow ?? UNKNOWN_MODEL_CONTEXT_WINDOW
  let snapshot =
    saved?.snapshot ??
    state.createHarnessSnapshot(
      {
        runId,
        parentRunId: input.parent?.runId,
        rootRunId: input.parent?.rootRunId,
        depth: input.parent ? input.parent.depth + 1 : 0,
        goal: input.goal,
        constraints: input.constraints ?? [],
        policy: {
          actorUserId: 'benchmark',
          allowedToolIds: input.toolNames,
          requiresPlan: false,
          deadlineAt: input.deadlineAt,
          executionPolicyVersion: 2,
          spendingMode: 'none',
          maxCostMicros: 0,
        },
      },
      Date.now(),
    )
  let checkpoint: HarnessRunnerCheckpoint | undefined = saved?.checkpoint
  const operations = new Set<string>(saved?.operations)
  const authorizeTool = async (name: string) => {
    state.assertHarnessRunnable(snapshot, Date.now())
    if (!snapshot.policy.allowedToolIds.includes(name)) throw new Error('Tool outside this run grant.')
  }
  const artifacts = runArtifacts(runId, input.deadlineAt, authorizeTool)
  if (saved) artifacts.restore(saved.artifacts)
  const ports: HarnessExecutionPorts = {
    claim: async () => {
      snapshot = state.claimHarnessExecution(snapshot, runId, Date.now())
      return true
    },
    read: async () => snapshot,
    apply: async (id, operation) => {
      if (!operations.has(id)) {
        if (operation.type === 'settle_child') {
          const child = children.get(operation.childRunId)
          if (!child) throw new Error('Unknown child.')
          snapshot = state.settleHarnessChild(snapshot, child, Date.now())
        } else snapshot = applyOperation(snapshot, operation, Date.now())
        operations.add(id)
        if (operation.type === 'replace_plan') {
          input.trace({
            type: 'plan',
            revision: snapshot.planRevision,
            steps: snapshot.plan.length,
            checks: snapshot.plan.filter((step) => step.requiresVerification).length,
          })
        }
        if (operation.type === 'transition_step' && operation.status === 'done') {
          const step = snapshot.plan.find((candidate) => candidate.id === operation.id)
          input.trace({
            type: 'milestone',
            revision: snapshot.planRevision,
            checkRequired: step?.requiresVerification ?? false,
            evidenceCount: step?.evidenceRefs.length ?? 0,
          })
        }
      }
      return snapshot
    },
    readEvidence: async (id, cursor, limit = 32) => {
      if (id) return snapshot.evidence.find((evidence) => evidence.id === id) ?? null
      const offset = Number(cursor ?? '0')
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 32) {
        throw new Error('Invalid benchmark evidence page.')
      }
      const evidence = [...snapshot.evidence].sort((left, right) => left.createdAt - right.createdAt)
      const next = offset + limit
      return {
        observations: evidence
          .slice(offset, next)
          .map(({ id, source, verdict, createdAt }) => ({ id, source, verdict, createdAt })),
        nextCursor: next < evidence.length ? String(next) : null,
      }
    },
    renewLease: async () => {},
    continueExecution: async (value) => {
      store?.publish({
        snapshot,
        checkpoint: value,
        operations: [...operations],
        children: [...children],
        artifacts: artifacts.save(),
      })
      checkpoint = value
      return snapshot
    },
    authorizeTool,
    readArtifact: artifacts.readArtifact,
    prepareModel: async (request) => {
      const prepared = await prepareHarnessContext(
        request,
        { contextWindow, modelContextWindow: contextWindow, maxOutputTokens: 16384 },
        ports,
        artifacts.prepare,
        input.summarize ??
          (async () => {
            throw new Error('Summary model unavailable.')
          }),
      )
      return {
        model: { modelId: input.modelId, credentialOwnerId: 'benchmark', purpose: 'response' },
        instructions: prepared.instructions,
        messages: prepared.messages,
        activeToolNames: request.toolNames,
        settings: { ...request.settings, maxOutputTokens: prepared.responseMaxOutputTokens },
      }
    },
    recordModelStep: async (step, id) => {
      const usage = captureHarnessModelUsage(step, input.modelId)
      await ports.apply(id, {
        type: 'record_receipt',
        receipt: { id, ...usage, contextWindow, costMicros: 0 },
      })
      input.trace({
        type: 'model',
        id,
        ...usage,
        finishReason: step.finishReason,
        toolNames: step.toolCalls.map((call) => call.toolName),
      })
    },
    recordToolResult: async (event) => {
      await ports.apply(`evidence:${event.toolCall.toolCallId}`, {
        type: 'record_evidence',
        evidence: harnessToolResultEvidence(event, Date.now()),
      })
    },
    delegate: async (request, callId) => {
      if (!input.child) return { rejected: true, reason: 'This host cannot start child runs.' }
      const id =
        'child-' +
        createHash('sha256')
          .update(JSON.stringify([runId, callId]))
          .digest('hex')
      const child: state.HarnessChild = {
        id,
        stepId: request.stepId,
        allowedToolIds: request.allowedToolIds,
        status: 'running',
        costMicros: 0,
        maxCostMicros: 0,
        evidenceRefs: [],
      }
      if (children.has(id)) return snapshot.children.find((c) => c.id === id)!
      try {
        await ports.apply('delegate:' + callId, {
          type: 'admit_child',
          child,
          goal: request.goal,
          constraints: request.constraints,
        })
      } catch (error) {
        return { rejected: true, reason: error instanceof Error ? error.message : 'Child admission failed.' }
      }
      const result = await input.child(request, id, snapshot)
      children.set(id, result)
      await ports.apply('settle:' + id, { type: 'settle_child', childRunId: id })
      return snapshot.children.find((c) => c.id === id)!
    },
    readChild: async (id) => {
      const result = children.get(id)
      if (!result) throw new Error('Unknown child.')
      return result
    },
    waitForChildren: async (ids) => {
      await Promise.all(ids.map((id) => ports.readChild(id)))
    },
    waitForInput: async (current) => {
      if (!input.ask || !current.blocker) return null
      const text = await input.ask(JSON.stringify(current.blocker.question) + '\nReply › ')
      if (!text.trim()) return null
      const id = 'input:' + current.revision
      await ports.apply(id, {
        type: 'record_evidence',
        evidence: {
          id,
          kind: 'user_input',
          source: 'terminal',
          verdict: 'observed',
          summary: text.slice(0, 2000),
          createdAt: Date.now(),
        },
      })
      return [{ role: 'user', content: text }]
    },
    waitForApproval: async (requests) => {
      if (!input.ask) return null
      const answer = await input.ask(
        JSON.stringify(requests.map(({ toolName, input }) => ({ toolName, input }))) +
          '\nAllow these actions? Type yes or no › ',
      )
      if (answer !== 'yes' && answer !== 'no') return null
      return requests.map(({ approvalId }) => ({ approvalId, approved: answer === 'yes' }))
    },
  }
  return { ports, continuation: () => checkpoint }
}
