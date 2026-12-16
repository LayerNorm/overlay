import { getToolName, isToolUIPart, type UIMessage } from 'ai'
import { buildAssistantVisualSequence, titleCaseUnderscore, TOOL_UI_DONE_STATES } from '@overlay/chat-core'
import { pendingPrivateApprovals, pendingPrivateQuestions, QUESTION_PART } from './private-thread-view'

/** A saved tool input is not evidence of a running turn. Only the live stream can show a spinner. */
export function privateReplyStatus(parts: UIMessage['parts'], latest: boolean, streaming: boolean) {
  const pending = latest ? pendingPrivateApprovals({ parts }) : []
  const questions = latest ? pendingPrivateQuestions({ parts }) : []
  const waiting = pending.length > 0 || questions.length > 0
  const working = streaming && !waiting
  const errors = new Set<string>()
  const lastStep = parts.findLastIndex(part => part.type === 'step-start')
  const visible = parts.filter((part, index) => {
    if (!isToolUIPart(part)) return true
    // The decision row replaces the running row. In a batch, answered tools still wait for their siblings.
    if (part.state === 'approval-requested' && part.approval?.id && latest) return false
    if (waiting && part.state === 'approval-responded') return false
    if (working || getToolName(part) === QUESTION_PART) return true
    const name = titleCaseUnderscore(getToolName(part)) || 'Tool'
    if (part.state === 'approval-requested') {
      errors.add(`${name} has no recorded approval. This request can’t be answered here.`)
      return false
    }
    if (part.state === 'output-denied'
      || (part.state === 'approval-responded' && !part.approval.approved)) {
      errors.add(`${name} was not approved. It didn’t run.`)
      return false
    }
    if (part.state === 'output-error' && index > lastStep) {
      const detail = part.errorText?.trim()
      if (detail?.includes('Model tried to call unavailable tool')) {
        const tool = getToolName(part)
        const retry = tool === 'image_generation' ? 'generate_image' : tool === 'video_generation' ? 'generate_video' : null
        errors.add(retry ? `The model used an unsupported media tool. Ask it to retry with ${retry}.`
          : `${name} is unavailable. Check the agent’s tools and try again.`)
      } else {
        errors.add(`${name} failed. ${detail || 'The tool returned no error details.'}`)
      }
      return false
    }
    if (!TOOL_UI_DONE_STATES.has(part.state)) {
      errors.add(`${name} stopped before returning a result. Check whether it ran before retrying.`)
      return false
    }
    return true
  })
  const blocks = buildAssistantVisualSequence(visible, { terminalState: working ? undefined : 'interrupted' })
  return { blocks, pending, questions, waiting, working, errors: [...errors] }
}
