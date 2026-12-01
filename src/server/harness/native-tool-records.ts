import 'server-only'

import { createHash } from 'node:crypto'
import type { HarnessToolFailure } from '@overlay/agent-runtime/harness-store'
import { logger } from '@/server/observability/logger'
import type { NativeHarnessToolsInput } from './native-tools'
import { applyHarnessOperation } from './state-steps'
import { harnessToolOutputEvidence } from './tool-evidence'
import type { HarnessToolCall } from './tools'

/** What a native tool call leaves on its run: its result as evidence, or why it failed. */
type NativeToolCall = HarnessToolCall & Pick<NativeHarnessToolsInput, 'access' | 'context'>

export function nativeToolExecutionFailure(call: NativeToolCall, error: unknown): HarnessToolFailure {
  const name = error instanceof Error ? error.name : ''
  const causeClass: HarnessToolFailure['causeClass'] = name === 'AbortError' ? 'abort_error'
    : name === 'ConvexError' ? 'convex_error'
      : name === 'RangeError' ? 'range_error'
        : name === 'TimeoutError' ? 'timeout_error'
          : name === 'TypeError' ? 'type_error'
            : name === 'ZodError' ? 'zod_error'
              : name === 'Error' ? 'error' : 'unknown_error'
  const rawCode = error && typeof error === 'object' && 'code' in error
    ? (error as { code?: unknown }).code : undefined
  const causeCode: HarnessToolFailure['causeCode'] = rawCode === 'ABORT_ERR' || rawCode === 'EAI_AGAIN'
    || rawCode === 'ECONNREFUSED' || rawCode === 'ECONNRESET' || rawCode === 'ENOTFOUND' || rawCode === 'ETIMEDOUT'
    ? rawCode : name === 'ZodError' ? 'ZOD_ERROR_DURING_EXECUTION' : 'TOOL_EXECUTION_FAILED'
  return {
    toolCallId: call.toolCallId,
    toolName: call.toolName,
    phase: 'execution',
    causeClass,
    causeCode,
    safeSummary: 'Tool execution failed; its effect may be uncertain.',
  }
}

export async function persistNativeToolFailure(call: NativeToolCall, failure: HarnessToolFailure) {
  const operationId = `tool-failure:${createHash('sha256').update(call.toolCallId).digest('hex')}`
  try {
    await applyHarnessOperation(call.access, operationId, { type: 'record_tool_failure', failure })
  } catch (error) {
    const writeFailure = nativeToolExecutionFailure(call, error)
    logger.warn('[harness] native tool failure record write failed', {
      runId: call.access.runId,
      workflowRunId: call.access.workflowRunId,
      operationId: call.toolCallId,
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      failurePhase: failure.phase,
      failureCode: failure.causeCode,
      writeFailureClass: writeFailure.causeClass,
      writeFailureCode: writeFailure.causeCode,
    })
  }
}

export async function recordNativeToolResultEvidence(call: NativeToolCall, result: unknown) {
  try {
    await applyHarnessOperation(call.access, `tool-evidence:${call.toolCallId}`, {
      type: 'record_evidence',
      evidence: harnessToolOutputEvidence({
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        input: call.input,
        output: result,
        success: true,
      }, Date.now()),
    })
  } catch (error) {
    // The tool already ran; a failed evidence write must not turn its result into a failure.
    logger.warn('[harness] native tool evidence write failed', {
      runId: call.access.runId,
      workflowRunId: call.access.workflowRunId,
      operationId: call.toolCallId,
      toolCallId: call.toolCallId,
      toolName: call.toolName,
      failureCode: 'EVIDENCE_WRITE_FAILED',
      causeClass: nativeToolExecutionFailure(call, error).causeClass,
    })
  }
}
