import 'server-only'

import {
  browserToolsCapabilitySchema,
  chromeBrowserText,
  type ChromeBrowserAction,
} from '@layernorm/overlay-agent-bridge-protocol'
import type { AgentEnvironment } from '@overlay/workspace-contracts'
import { effectiveAgentEnvironmentStatus } from '@/shared/agents/environment-status'
import type { LocalComputerService } from './LocalComputerService'

/** A person's own Chrome, connected through the Overlay extension (internal/develop/chrome-extension.md). */
export type ConnectedBrowser = { environmentId: string; workspaceId: string; name: string }

export type BrowserUnavailableReason =
  | { kind: 'offline'; name: string; lastSeenAt?: number }
  | { kind: 'not_set_up' }

/** The person may be asked to allow a site, so a call waits longer than the action itself takes. */
export const BROWSER_ACTION_TIMEOUT_MS = 120_000

/** Sends `chrome_browser` calls over the same channel as This Mac, to environments of kind `browser` only. */
export class BrowserService {
  private readonly now: () => number

  constructor(private readonly dependencies: {
    channel: Pick<LocalComputerService, 'execute'>
    listEnvironments: (input: { workspaceId: string }) => Promise<AgentEnvironment[]>
    agentName: (input: { workspaceId: string; agentId: string }) => Promise<string | undefined>
    now?: () => number
  }) {
    this.now = dependencies.now ?? Date.now
  }

  /** The person's own approved browsers, most recently seen first. Nobody else's is ever considered. */
  private async mine(input: { workspaceId: string; userId: string }) {
    return (await this.dependencies.listEnvironments({ workspaceId: input.workspaceId }))
      .filter((environment) => environment.kind === 'browser'
        && environment.approvedByUserId === input.userId
        && environment.revokedAt === undefined && environment.status !== 'revoked' && environment.status !== 'pending'
        && browserToolsCapabilitySchema.safeParse(environment.capabilities.browserTools).success)
      .sort((left, right) => (right.lastSeenAt ?? 0) - (left.lastSeenAt ?? 0))
  }

  async findForUser(input: { workspaceId: string; userId: string }): Promise<ConnectedBrowser | null> {
    const online = (await this.mine(input)).find((environment) => effectiveAgentEnvironmentStatus(environment, this.now()) === 'online')
    return online ? { environmentId: online.id, workspaceId: online.workspaceId, name: online.name } : null
  }

  async unavailableReason(input: { workspaceId: string; userId: string }): Promise<BrowserUnavailableReason> {
    const [latest] = await this.mine(input)
    if (!latest) return { kind: 'not_set_up' }
    return { kind: 'offline', name: latest.name, ...(latest.lastSeenAt ? { lastSeenAt: latest.lastSeenAt } : {}) }
  }

  async execute(input: {
    browser: ConnectedBrowser; userId: string; agentId?: string; runId: string; sessionId: string; action: ChromeBrowserAction
  }): Promise<{ result: Record<string, unknown>; text: string }> {
    // The name the person sees when asked to allow a site, so it comes from the database, never from the model.
    const agentName = (input.agentId
      ? await this.dependencies.agentName({ workspaceId: input.browser.workspaceId, agentId: input.agentId })
      : undefined)?.trim().slice(0, 80) || 'Overlay'
    const result = await this.dependencies.channel.execute({
      computer: input.browser,
      userId: input.userId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      toolName: 'chrome_browser',
      request: { kind: 'browser', input: input.action, agentName, runId: input.runId, sessionId: input.sessionId },
      actionTimeoutMs: BROWSER_ACTION_TIMEOUT_MS,
    })
    return { result, text: chromeBrowserText(input.action, result) }
  }
}
