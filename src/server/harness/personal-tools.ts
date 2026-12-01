import type { ToolSet } from 'ai'
import { runJobStatus, type RunJobStatus } from '@layernorm/overlay-agent-bridge-protocol'
import { FatalError } from 'workflow'
import type { PersonalChatWorkToolDefinition, PersonalChatWorkToolingContext } from '@/shared/agents/personal-chat-work'
import type { HarnessJob } from './ports'
import { createHarnessTools } from './tools'
import type { PersonalHarnessAccess } from './personal-access'

export type PersonalHarnessToolsInput = {
  access: PersonalHarnessAccess
  context: Omit<PersonalChatWorkToolingContext, 'entitlements' | 'paid'>
  definitions: PersonalChatWorkToolDefinition[]
}

async function executeAuthorizedTool(args: {
  access: PersonalHarnessAccess
  context: PersonalHarnessToolsInput['context']
  toolName: string
  input: unknown
  messages: unknown[]
  toolCallId: string
  approved: boolean
}) {
  'use step'
  const [{ refreshPersonalHarnessAccess }, { executePersonalChatWorkTool, personalChatWorkToolNeedsApproval }] = await Promise.all([
    import('./personal-access'),
    import('@/server/conversations/personal-chat-work-tools'),
  ])
  const context = await refreshPersonalHarnessAccess(args.access, args.context, args.toolName, { renewalMode: true, renewLease: true })
  const options = {
    context: { ...context, agentRunId: args.access.agentRunId, toolName: args.toolName },
    messages: args.messages, toolCallId: args.toolCallId,
  }
  if (await personalChatWorkToolNeedsApproval(args.input, options) && !args.approved) {
    throw new FatalError('This personal action requires fresh approval.')
  }
  return executePersonalChatWorkTool(args.input, {
    context: { ...context, agentRunId: args.access.agentRunId, harnessRunId: args.access.runId, toolName: args.toolName },
    messages: args.messages,
    toolCallId: args.toolCallId,
    artifactPublicationAuthority: { kind: 'personal', access: args.access, context: args.context },
  })
}

/** A job check for `harness_wait`: the same fresh authorization as the tool itself, without a row in the chat. */
export async function readPersonalHarnessJob(
  input: Pick<PersonalHarnessToolsInput, 'access' | 'context'>,
  job: HarnessJob,
): Promise<RunJobStatus> {
  'use step'
  const [{ refreshPersonalHarnessAccess }, { executePersonalChatWorkTool }, { PersonalToolUnavailableError }] = await Promise.all([
    import('./personal-access'),
    import('@/server/conversations/personal-chat-work-tools'),
    import('@/server/conversations/personal-tool-unavailable'),
  ])
  const toolName = 'computer_terminal'
  const context = await refreshPersonalHarnessAccess(input.access, input.context, toolName, { renewalMode: true, renewLease: true })
  // Refreshing access only takes a lost tool off this list, so a wait must stop here.
  if (context.accountAllowedToolIds && !context.accountAllowedToolIds.includes(toolName)) {
    throw new FatalError('This account can no longer use terminal sessions.')
  }
  // Access was just checked, so a missing tool means that no computer can be reached: for example, the Mac is asleep.
  const unreachable = (error: unknown) => {
    if (error instanceof PersonalToolUnavailableError) return { error: 'The computer is offline.' }
    throw error
  }
  return runJobStatus(await executePersonalChatWorkTool({ action: 'status', id: job.terminalId, ...(job.target ? { target: job.target } : {}) }, {
    context: { ...context, agentRunId: input.access.agentRunId, harnessRunId: input.access.runId, toolName },
    messages: [], toolCallId: `job:${job.terminalId}`,
  }).catch(unreachable))
}

async function toolNeedsApproval(args: {
  access: PersonalHarnessAccess
  context: PersonalHarnessToolsInput['context']
  toolName: string
  input: unknown
  messages: unknown[]
  toolCallId: string
}) {
  'use step'
  const [{ refreshPersonalHarnessAccess }, { personalChatWorkToolNeedsApproval }] = await Promise.all([
    import('./personal-access'),
    import('@/server/conversations/personal-chat-work-tools'),
  ])
  const context = await refreshPersonalHarnessAccess(args.access, args.context, args.toolName, { renewalMode: true, renewLease: true })
  return personalChatWorkToolNeedsApproval(args.input, {
    context: { ...context, agentRunId: args.access.agentRunId, toolName: args.toolName },
    messages: args.messages,
    toolCallId: args.toolCallId,
  })
}

export function createPersonalHarnessTools(input: PersonalHarnessToolsInput): ToolSet {
  const context = { access: input.access, context: input.context }
  return createHarnessTools(input.definitions, {
    needsApproval: call => toolNeedsApproval({ ...context, ...call }),
    execute: (call, approved) => executeAuthorizedTool({ ...context, ...call, approved }),
  })
}

// Tool side effects have their own idempotency keys. A failed execution is
// returned to the model rather than retried invisibly by the workflow engine.
executeAuthorizedTool.maxRetries = 0
