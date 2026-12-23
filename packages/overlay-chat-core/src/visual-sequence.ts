import {
  normalizeAgentAssistantText,
  withoutLegacyCompletionCheck,
  redactOpaqueNotebookFileIdsInVisibleText,
  splitRedactedThinkingSegments,
} from './agent-assistant-text'
import {
  buildGeneratedUiPart,
  buildStreamingGeneratedUiPart,
  isGeneratedUiPart,
} from './generated-ui'
import { TOOL_UI_DONE_STATES } from './constants'
import { readAnsweredQuestions, RUN_QUESTION_TOOL_NAME } from './run-answers'
import type { AssistantVisualBlock, ToolVisualBlock } from './types'
import { getToolName, isReasoningUIPart, isToolUIPart } from './ui-parts'

/** Preserve message `parts` order so tools and text interleave (matches stream / persisted transcript). */
export type TerminalAssistantState = 'completed' | 'error' | 'cancelled' | 'interrupted'

/** Plans and questions have their own UI, so their tool calls aren't work to show. An answered question is a block of its own. */
function isHarnessControlTool(toolName: string | undefined): boolean {
  // A wait can last an hour, so it shows as a row. Cloud transcripts never include it.
  return Boolean(toolName?.startsWith('harness_')) && toolName !== 'harness_wait'
}

function answeredQuestionBlock(toolName: string | undefined, key: string | undefined, input: unknown, output: unknown): AssistantVisualBlock | null {
  if (toolName !== RUN_QUESTION_TOOL_NAME) return null
  const items = readAnsweredQuestions(input, output)
  return items && { kind: 'question', key: key?.trim() || 'question', items }
}

export function isStorageOmissionMarker(part: unknown): boolean {
  if (!part || typeof part !== 'object') return false
  const { type, text, storageOmittedParts } = part as { type?: unknown; text?: unknown; storageOmittedParts?: unknown }
  return type === 'text' && (text === '[Earlier progress is available in the full trace]'
    || (typeof storageOmittedParts === 'number' && storageOmittedParts > 0))
}

export function buildAssistantVisualSequence(
  parts: unknown[] | undefined,
  options: { terminalState?: TerminalAssistantState } = {},
): AssistantVisualBlock[] {
  if (!parts?.length) return []
  const remoteRunOutcome = getRemoteRunOutcome(parts)
  const out: AssistantVisualBlock[] = []
  for (const p of parts) {
    if (isStorageOmissionMarker(p)) continue
    const remote = p as { type?: string; data?: Record<string, unknown> }
    const remoteToolName = remote.type === 'data-remote-agent-plan' ? 'remote_plan'
      : remote.type === 'data-remote-agent-diff' ? 'remote_diff'
        : remote.type === 'data-remote-agent-terminal' ? 'remote_terminal' : null
    if (remoteToolName && remote.data) {
      out.push({ kind: 'tool', key: String(remote.data.key ?? `${remoteToolName}-${out.length}`),
        name: remoteToolName, state: remoteToolName === 'remote_terminal'
          && remote.data.status === 'running' && !remoteRunOutcome
          ? 'input-available' : 'output-available', toolInput: remote.data,
        toolOutput: remote.data })
      continue
    }
    const legacy = p as {
      type?: string
      toolInvocation?: {
        toolCallId?: string
        toolName?: string
        state?: string
        toolInput?: Record<string, unknown>
        toolOutput?: unknown
      }
    }
    if (legacy?.type === 'tool-invocation' && legacy.toolInvocation?.toolName) {
      const inv = legacy.toolInvocation
      if (isHarnessControlTool(inv.toolName)) {
        const question = answeredQuestionBlock(inv.toolName, inv.toolCallId, inv.toolInput, inv.toolOutput)
        if (question) out.push(question)
        continue
      }
      if (inv.toolName === 'present_generated_ui') {
        const output = inv.toolOutput && typeof inv.toolOutput === 'object'
          ? inv.toolOutput as Record<string, unknown>
          : null
        if (output?.success === true) {
          const part = buildGeneratedUiPart(
            inv.toolCallId || (typeof output.id === 'string' && output.id.trim()) || `generated-ui-${out.length}`,
            output.generatedUi,
          )
          if (part) {
            out.push({ kind: 'generated-ui', part })
            continue
          }
        }
        if (!output && (inv.state === 'input-streaming' || inv.state === 'input-available')) {
          const part = buildStreamingGeneratedUiPart(
            inv.toolCallId || `generated-ui-${out.length}`,
            inv.toolInput,
          )
          if (part) {
            out.push({ kind: 'generated-ui', part })
            continue
          }
        }
        continue
      }
      out.push({
        kind: 'tool',
        key: (inv.toolCallId && inv.toolCallId.trim()) || `legacy-inv-${out.length}`,
        name: inv.toolName as string,
        state: awaitsApproval(inv, options.terminalState)
          ? 'input-available'
          : resolveToolState(inv.toolName, inv.state, remoteRunOutcome, options.terminalState),
        toolInput: inv.toolInput,
        toolOutput: inv.toolOutput,
      })
      continue
    }
    if (isToolUIPart(p)) {
      const part = p as {
        toolCallId?: string
        state: string
        input?: Record<string, unknown>
        output?: unknown
      }
      const toolName = getToolName(p)
      if (isHarnessControlTool(toolName)) {
        const question = answeredQuestionBlock(toolName, part.toolCallId, part.input, part.output)
        if (question) out.push(question)
        continue
      }
      if (toolName === 'present_generated_ui') {
        const output = part.output && typeof part.output === 'object'
          ? part.output as Record<string, unknown>
          : null
        if (output?.success === true) {
          const generatedPart = buildGeneratedUiPart(
            part.toolCallId || (typeof output.id === 'string' && output.id.trim()) || `generated-ui-${out.length}`,
            output.generatedUi,
          )
          if (generatedPart) {
            out.push({ kind: 'generated-ui', part: generatedPart })
            continue
          }
        }
        if (!output && (part.state === 'input-streaming' || part.state === 'input-available')) {
          const generatedPart = buildStreamingGeneratedUiPart(
            part.toolCallId || `generated-ui-${out.length}`,
            part.input,
          )
          if (generatedPart) {
            out.push({ kind: 'generated-ui', part: generatedPart })
            continue
          }
        }
        continue
      }
      out.push({
        kind: 'tool',
        key: (part.toolCallId && part.toolCallId.trim()) || `sdk-tool-${out.length}`,
        name: toolName,
        state: resolveToolState(toolName, part.state, remoteRunOutcome, options.terminalState),
        toolInput: part.input,
        toolOutput: part.output,
      })
      continue
    }
    if (isReasoningUIPart(p)) {
      const part = p as { type: 'reasoning'; text?: string; state?: string }
      const merged = normalizeAgentAssistantText(part.text?.trim() || '')
      if (!merged) continue
      const prev = out[out.length - 1]
      if (prev?.kind === 'reasoning') {
        prev.text = normalizeAgentAssistantText(`${prev.text}\n\n${merged}`)
      } else {
        out.push({
          kind: 'reasoning',
          key: `reasoning-${out.length}`,
          text: merged,
          state: options.terminalState ? 'done' : part.state,
        })
      }
      continue
    }
    const pt = p as { type?: string; text?: string; url?: string; mediaType?: string }
    if (isGeneratedUiPart(p)) {
      out.push({ kind: 'generated-ui', part: p })
      continue
    }
    if (pt.type === 'file' && typeof pt.url === 'string' && pt.url) {
      out.push({ kind: 'file', url: pt.url, mediaType: pt.mediaType })
      continue
    }
    if ((pt.type === 'text' || pt.type === 'output-text') && typeof pt.text === 'string') {
      const segList = splitRedactedThinkingSegments(withoutLegacyCompletionCheck(pt.text))
      for (const seg of segList) {
        if (seg.kind === 'text') {
          const merged = normalizeAgentAssistantText(seg.text)
          if (!merged) continue
          const prev = out[out.length - 1]
          if (prev?.kind === 'text') {
            prev.text = normalizeAgentAssistantText(`${prev.text}\n\n${merged}`)
          } else {
            out.push({ kind: 'text', text: merged })
          }
        } else {
          const merged = redactOpaqueNotebookFileIdsInVisibleText(seg.text.trim())
          if (!merged) continue
          const prev = out[out.length - 1]
          if (prev?.kind === 'reasoning') {
            prev.text = redactOpaqueNotebookFileIdsInVisibleText(
              `${prev.text}\n\n${merged}`.trim(),
            )
          } else {
            out.push({
              kind: 'reasoning',
              key: `reasoning-${out.length}`,
              text: merged,
            })
          }
        }
      }
    }
  }

  settleSkippedCalls(out)

  const remoteActionStates = new Map<string, ToolVisualBlock['state']>()
  for (const block of out) {
    if (block.kind === 'tool' && block.name === 'remote_action') remoteActionStates.set(block.key, block.state)
  }
  for (const block of out) {
    if (block.kind !== 'tool' || block.name !== 'remote_terminal') continue
    const actionState = remoteActionStates.get(block.key)
    if (actionState) block.state = actionState
  }

  for (let i = 0; i < out.length - 1; i++) {
    const rBlk = out[i]
    const tBlk = out[i + 1]
    if (
      rBlk?.kind === 'reasoning' &&
      tBlk?.kind === 'text' &&
      /^'[a-zA-Z]/.test(tBlk.text)
    ) {
      let wordStart = rBlk.text.length
      while (wordStart > 0 && !/\s/.test(rBlk.text[wordStart - 1]!)) wordStart -= 1
      if (wordStart < rBlk.text.length) {
        const word = rBlk.text.slice(wordStart)
        rBlk.text = rBlk.text.slice(0, rBlk.text.length - word.length).trim()
        tBlk.text = word + tBlk.text
      }
    }
  }

  return out
}

/**
 * A reply only writes on once every call before the text has settled, so a call still open by then never ran: the person
 * declined it. Left open, its row would say "Running" for good and hide the "Thinking" line.
 */
function settleSkippedCalls(blocks: AssistantVisualBlock[]) {
  const lastText = blocks.findLastIndex((block) => block.kind === 'text')
  for (const block of blocks.slice(0, Math.max(0, lastText))) {
    if (block.kind !== 'tool' || block.name.startsWith('remote_') || TOOL_UI_DONE_STATES.has(block.state)) continue
    if (block.state !== 'output-error' && block.state !== 'input-error') block.state = 'output-denied'
  }
}

type RemoteRunOutcome = 'completed' | 'failed' | 'cancelled' | 'recoverable'

function getRemoteRunOutcome(parts: unknown[]): RemoteRunOutcome | null {
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index] as { type?: string; data?: { state?: unknown } }
    if (part?.type !== 'data-remote-agent-status') continue
    const state = part.data?.state
    if (state === 'completed' || state === 'failed' || state === 'cancelled' || state === 'recoverable') {
      return state
    }
  }
  return null
}

/**
 * A call saved while it waits for the person's approval. The step around it has settled, so the reply reads as
 * complete, but the call has not run: it shows as about to run ("Reading notes.txt") until the result replaces it.
 */
function awaitsApproval(invocation: { state?: string; approvalStatus?: unknown }, terminalState?: TerminalAssistantState) {
  return invocation.state === 'input-available' && invocation.approvalStatus === 'requested'
    && (terminalState === undefined || terminalState === 'completed')
}

function resolveToolState(
  toolName: string | undefined,
  state: string | undefined,
  outcome: RemoteRunOutcome | null,
  terminalState?: TerminalAssistantState,
) {
  const current = state ?? 'output-available'
  if (TOOL_UI_DONE_STATES.has(current) || current === 'output-error' || current === 'output-denied') return current
  if (current === 'input-error') return 'output-error'
  if (terminalState) return terminalState === 'completed' ? 'output-available' : 'output-error'
  if (toolName === 'remote_action' && outcome) {
    return outcome === 'completed' ? 'output-available' : 'output-error'
  }
  return current
}
