import { homedir, platform } from 'node:os'
import type { ParsedPrivateRequest } from './private-threads-protocol.js'
import type { OverlayToolsConnection } from './private-threads-overlay-tools.js'
import type { LocalMcpTurn } from './private-threads-local-mcp.js'
import { HARNESS_PROGRESS_UPDATES } from '@layernorm/overlay-agent-bridge-protocol'
import { RECALL_INSTRUCTIONS } from './private-threads-recall.js'

type SendRequest = Extract<ParsedPrivateRequest, { method: 'send' }>

/** The model's instructions for one turn of a thread on this computer. */
export function instructionsFor(request: Pick<SendRequest, 'agent' | 'roots'>, overlay: OverlayToolsConnection | null, localMcp: LocalMcpTurn | null, project: string): string {
  const os = platform() === 'darwin' ? 'macOS' : platform() === 'win32' ? 'Windows' : 'Linux'
  return [
    `You are ${request.agent.name}, an agent in Overlay.`,
    request.agent.instructions?.trim() ?? '',
    [
      'This thread runs on the person\'s own computer and is stored there. It reaches Overlay\'s cloud only if they turn on Sync.',
      `You work on this ${os} computer with the computer tools, in these folders: ${request.roots.join(', ')}.`,
      `The person's home folder is ${homedir()}. Use absolute paths.`,
      `Today is ${new Date().toDateString()}.`,
      RECALL_INSTRUCTIONS,
      'Work step by step, check your results, and finish with a short summary of what you did.',
      HARNESS_PROGRESS_UPDATES,
      'Group ready plan updates. Before asking for input, verify what is missing and finish any work that does not depend on it.',
    ].join('\n'),
    project,
    overlay && Object.keys(overlay.tools).length > 0 ? overlay.instructions : '',
    localMcp?.instructions ?? '',
  ].filter(Boolean).join('\n\n')
}

/** Provider errors can echo request details; keep the message and drop anything that looks like a key. */
export function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message
    .replace(/(sk|key|pk|AIza)[-_A-Za-z0-9]{12,}/g, '[redacted]')
    .replace(/ovmcu_[a-z]_[-_.A-Za-z0-9]+/g, '[redacted]')
    .replace(/ovlp_[A-Za-z0-9]+/g, '[redacted]')
    .slice(0, 1_000) || 'The model call failed.'
}
