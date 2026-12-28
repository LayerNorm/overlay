import { homedir, platform } from 'node:os'
import { shellGuidance } from './local-shell.js'
import type { ParsedPrivateRequest } from './private-threads-protocol.js'
import type { OverlayToolsConnection } from './private-threads-overlay-tools.js'
import type { LocalMcpTurn } from './private-threads-local-mcp.js'
import { agentInstructions, agentRunInstructions } from '@layernorm/overlay-agent-bridge-protocol'
import { RECALL_TOOLS } from './private-threads-messages.js'
import { RECALL_INSTRUCTIONS } from './private-threads-recall.js'

type SendRequest = Extract<ParsedPrivateRequest, { method: 'send' }>

/**
 * One turn's instructions for a thread on this computer: the shared ones every Overlay agent gets (`agent-instructions.ts`
 * in the bridge package) and what only this computer knows. Write a rule here only when it is about this computer.
 *
 * The server knows the agent's role and memory, so it sends that part with its tools (`overlay.instructions`).
 */
export function instructionsFor(options: {
  request: Pick<SendRequest, 'agent' | 'roots'>
  overlay: OverlayToolsConnection | null
  localMcp: LocalMcpTurn | null
  project: string
  /** The person changed the thread's folder after its first message. */
  folderChanged?: boolean
  /** The names of the agent's own tools this turn. */
  tools: readonly string[]
  /** The tools that manage the run: plan, questions, waiting. */
  runTools: readonly string[]
  /** The caller's runner adds the run instructions itself (the CLI uses the cloud runner). */
  runnerAddsRunInstructions?: boolean
}): string {
  const { request, overlay, localMcp } = options
  return [
    agentInstructions({
      name: request.agent.name,
      instructions: request.agent.instructions,
      surface: 'computer',
      tools: options.tools,
      runTools: options.runTools,
      personWaiting: true,
      context: [
        '',
        thisComputer(request.roots, options.tools, options.folderChanged === true),
        options.project,
        overlay && Object.keys(overlay.tools).length > 0 ? overlay.instructions : '',
        localMcp?.instructions ?? '',
      ].filter((part, index) => index === 0 || part).join('\n\n'),
    }),
    options.runnerAddsRunInstructions ? '' : agentRunInstructions(options.runTools),
  ].filter(Boolean).join('\n\n')
}

function thisComputer(roots: readonly string[], tools: readonly string[], folderChanged: boolean): string {
  const os = platform() === 'darwin' ? 'macOS' : platform() === 'win32' ? 'Windows' : 'Linux'
  return [
    'This thread runs on the person\'s own computer and is stored there. It reaches Overlay\'s cloud only if they turn on Sync.',
    `You work on this ${os} computer with the computer tools, in these folders: ${roots.join(', ')}.`,
    folderChanged ? 'The person changed this thread\'s folder. Earlier messages may name another one, which you can no longer use.' : '',
    shellGuidance(platform()),
    `The person's home folder is ${homedir()}. Use absolute paths.`,
    `Today is ${new Date().toDateString()}.`,
    'Calls you make in one step all run at once, so put changes that depend on each other, or touch the same file, in separate steps.',
    tools.includes(RECALL_TOOLS.search) ? RECALL_INSTRUCTIONS : '',
  ].filter(Boolean).join('\n')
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
