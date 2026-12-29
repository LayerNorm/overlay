import 'server-only'

import {
  browserToolsCapabilitySchema,
  chromeBrowserText,
  type BrowserUploadFile,
  type ChromeBrowserAction,
} from '@layernorm/overlay-agent-bridge-protocol'
import type { AgentEnvironment } from '@overlay/workspace-contracts'
import { effectiveAgentEnvironmentStatus } from '@/shared/agents/environment-status'
import type { LocalComputerService } from './LocalComputerService'

/** A person's own Chrome, connected through the Overlay extension (internal/develop/chrome-extension.md). */
export type ConnectedBrowser = { environmentId: string; workspaceId: string; name: string }

export type BrowserUnavailableReason =
  | { kind: 'offline'; name: string; lastSeenAt?: number }
  | { kind: 'paused'; name: string }
  | { kind: 'not_set_up' }
  | { kind: 'connected_later' }

/** `requestedAt` is when the person asked; without it, what a new request would use. */
type BrowserRequest = { workspaceId: string; userId: string; requestedAt?: number }

const isRevoked = (environment: AgentEnvironment) => environment.revokedAt !== undefined || environment.status === 'revoked'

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

  private async mine(input: { workspaceId: string; userId: string }) {
    return (await this.dependencies.listEnvironments({ workspaceId: input.workspaceId }))
      .filter((environment) => environment.kind === 'browser' && environment.approvedByUserId === input.userId
        && environment.approvedAt !== undefined)
      .sort((left, right) => right.approvedAt! - left.approvedAt! || left.id.localeCompare(right.id))
  }

  /**
   * The one browser a request may use: the person's newest connection when they made it. Heartbeats never change it,
   * and neither does going offline, being removed, or connecting another browser later, so a run never moves between
   * browsers, where tabs, "Allow once" and Stop would not follow it.
   */
  private async choose(input: BrowserRequest) {
    const requestedAt = input.requestedAt ?? this.now()
    const mine = await this.mine(input)
    const connectedThen = mine.filter((environment) => environment.approvedAt! <= requestedAt
      && (isRevoked(environment) ? (environment.revokedAt ?? 0) > requestedAt : true))
    return { chosen: await this.offWithComputer(connectedThen[0], input), later: mine.some((environment) => environment.approvedAt! > requestedAt && !isRevoked(environment)) }
  }

  /** Turning a computer off turns Chrome on it off too. */
  private async offWithComputer(browser: AgentEnvironment | undefined, input: BrowserRequest) {
    if (!browser?.computerEnvironmentId || browser.pausedAt !== undefined) return browser
    const computer = (await this.dependencies.listEnvironments({ workspaceId: input.workspaceId }))
      .find(({ id, approvedByUserId }) => id === browser.computerEnvironmentId && approvedByUserId === input.userId)
    return computer?.pausedAt === undefined || isRevoked(computer) ? browser : { ...browser, pausedAt: computer.pausedAt }
  }

  async findForUser(input: BrowserRequest): Promise<ConnectedBrowser | null> {
    const { chosen } = await this.choose(input)
    return chosen && !isRevoked(chosen) && chosen.pausedAt === undefined && browserToolsCapabilitySchema.safeParse(chosen.capabilities.browserTools).success
      && effectiveAgentEnvironmentStatus(chosen, this.now()) === 'online'
      ? { environmentId: chosen.id, workspaceId: chosen.workspaceId, name: chosen.name } : null
  }

  async unavailableReason(input: BrowserRequest): Promise<BrowserUnavailableReason> {
    const { chosen, later } = await this.choose(input)
    if (later) return { kind: 'connected_later' }
    if (!chosen || isRevoked(chosen)) return { kind: 'not_set_up' }
    if (chosen.pausedAt !== undefined) return { kind: 'paused', name: chosen.name }
    return { kind: 'offline', name: chosen.name, ...(chosen.lastSeenAt ? { lastSeenAt: chosen.lastSeenAt } : {}) }
  }

  async execute(input: {
    browser: ConnectedBrowser; userId: string; agentId?: string; runId: string; sessionId: string; action: ChromeBrowserAction
    /** The file `upload_file` gives the page. */
    file?: BrowserUploadFile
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
      request: { kind: 'browser', input: input.action, agentName, runId: input.runId, sessionId: input.sessionId, ...(input.file ? { file: input.file } : {}) },
      actionTimeoutMs: BROWSER_ACTION_TIMEOUT_MS,
    })
    return { result, text: chromeBrowserText(input.action, result) }
  }
}
