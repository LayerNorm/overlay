import 'server-only'

import type { ToolSet } from '@/server/ai/sdk'
import { getOverlayServerContext } from '@/server/bootstrap'
import { logger } from '@/server/observability/logger'
import { COMPUTER_TOOL_IDS } from '@/shared/agents/tool-groups'
import { ConvexThreadWorkRepository } from '@/server/agents/thread-work/ConvexThreadWorkRepository'

type ComputerThread = { conversationId: string; userId: string; workspaceId: string }

/**
 * Wraps the computer tools of a cloud thread on the person's behalf (internal/develop/local-computer.md): a call that
 * would run on their own computer (target "local", or no target when the agent has no cloud computer) asks first,
 * until they allow it. The harness runs a call that needs approval only after the person allows it, so running one
 * means they did: the thread then remembers that computer and later calls to it don't ask. Allowing one computer never
 * allows another: when the call would reach a different one of theirs, it asks again.
 */
export function askBeforeFirstComputerUse(tools: ToolSet, thread: ComputerThread & { cloudByDefault: boolean }, deps: {
  allowedComputer(conversationId: string): Promise<string | null>
  /** The computer of theirs a call would reach now, if any. */
  currentComputer(thread: ComputerThread): Promise<string | null>
  allow(thread: ComputerThread & { environmentId: string }): Promise<void>
} = defaultComputerAllowance()): ToolSet {
  const wrapped: ToolSet = { ...tools }
  const scope: ComputerThread = { conversationId: thread.conversationId, userId: thread.userId, workspaceId: thread.workspaceId }
  const reachesComputer = (input: unknown) => {
    const target = input && typeof input === 'object' ? (input as { target?: unknown }).target : undefined
    return target === 'local' || (target === undefined && !thread.cloudByDefault)
  }
  const computers = async () => {
    const [allowed, current] = await Promise.all([
      deps.allowedComputer(scope.conversationId).catch((_error: unknown) => null),
      deps.currentComputer(scope).catch((_error: unknown) => null),
    ])
    return { allowed, current }
  }
  for (const id of COMPUTER_TOOL_IDS) {
    const original = tools[id] as (ToolSet[string] & {
      needsApproval?: boolean | ((input: unknown, options: unknown) => boolean | Promise<boolean>)
      execute?: (input: unknown, options: unknown) => unknown
    }) | undefined
    if (!original?.execute) continue
    const execute = original.execute.bind(original)
    const needs = original.needsApproval
    const asks = async (input: unknown) => {
      if (!reachesComputer(input)) return false
      const { allowed, current } = await computers()
      return !allowed || allowed !== current
    }
    wrapped[id] = {
      ...original,
      needsApproval: async (input: unknown, options: unknown) => await asks(input)
        || (typeof needs === 'function' ? await needs(input, options) : needs === true),
      execute: async (input: unknown, options: unknown) => {
        if (reachesComputer(input)) {
          // Running a call to a computer not yet allowed means the person just allowed it: remember that computer.
          const { allowed, current } = await computers()
          if (current && allowed !== current) await deps.allow({ ...scope, environmentId: current })
        }
        return await execute(input, options)
      },
    } as ToolSet[string]
  }
  return wrapped
}

function defaultComputerAllowance() {
  const repository = new ConvexThreadWorkRepository()
  return {
    allowedComputer: (conversationId: string) => repository.allowedComputer(conversationId),
    currentComputer: async (thread: ComputerThread) => {
      const computer = await getOverlayServerContext().localComputerService?.findForUser({ workspaceId: thread.workspaceId, userId: thread.userId })
      return computer?.environmentId ?? null
    },
    allow: (input: ComputerThread & { environmentId: string }) => repository.allowComputer(input)
      .catch((error: unknown) => logger.warn('[computers] could not remember the allowed computer', { error })),
  }
}

/**
 * A person's own chat with Overlay asks the same way. It doesn't when it runs as an agent (the agent's tooling asks),
 * in a room others can read, in an automation or when the thread is set to run on their Mac. A call with no target
 * runs on their cloud Computer when they have one, and on their own computer otherwise.
 */
export async function askBeforeComputerInChat(tools: ToolSet, chat: {
  conversationId?: string
  workspaceId?: string
  userId: string
  agentId?: string
  sharedRoom?: boolean
  computerApprovalContext?: 'work' | 'automation'
  computerTarget?: 'cloud' | 'local'
}, hasCloudComputer: (workspaceId: string, userId: string) => Promise<boolean> = defaultHasCloudComputer): Promise<ToolSet> {
  if (!chat.conversationId || !chat.workspaceId || chat.agentId !== undefined || chat.sharedRoom
    || chat.computerApprovalContext !== 'work' || chat.computerTarget === 'local'
    || !COMPUTER_TOOL_IDS.some((id) => tools[id])) return tools
  const cloudByDefault = chat.computerTarget === 'cloud'
    || await hasCloudComputer(chat.workspaceId, chat.userId).catch((_error: unknown) => false)
  return askBeforeFirstComputerUse(tools, {
    conversationId: chat.conversationId, workspaceId: chat.workspaceId, userId: chat.userId, cloudByDefault,
  })
}

async function defaultHasCloudComputer(workspaceId: string, userId: string) {
  return Boolean(await getOverlayServerContext().appData.repositories.computers.findByOwner(workspaceId, 'user', userId))
}
