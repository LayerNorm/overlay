import 'server-only'

import type { ToolSet } from '@/server/ai/sdk'
import { prepareActTooling, preloadActExternalToolTasks } from '@/server/app-api/v1/conversations/act/tooling'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { getInternalApiBaseUrl } from '@/server/web/app-url'
import { logger } from '@/server/observability/logger'
import { getOverlayServerContext } from '@/server/bootstrap'
import { COMPUTER_TOOL_IDS } from '@/shared/agents/tool-groups'
import { ConvexThreadWorkRepository } from '@/server/agents/thread-work/ConvexThreadWorkRepository'
import type { McpToolApprovalFn } from '@/server/tools/mcp-tools'
import { resolveSharedRoom } from '@/server/agents/shared-room'
import { memoryOwnerForPlace, type MemoryPlaceAgent } from '@/shared/agents/agent-memory'
import { assignedTaskToolIdsToAdd, findAssignedTaskId, scopeAssignedTaskTools } from '@/server/agents/assigned-task-tools'
import {
  agentToolCapabilities,
  allAgentToolGrantIds,
  normalizeAgentToolGrant,
  overlayToolIdsFromGrant,
  type AgentToolCapability,
  localThreadComputerToolIds,
} from '@/shared/agents/tool-groups'
import type { Entitlements } from '@/shared/app/app-contracts'
import type { ArtifactPublicationAuthority } from '@/server/files/ArtifactPublicationAuthority'
import type { ThreadWork } from '@/shared/agents/thread-work'

/** Web-search tools, which have no overlay tool id to filter on. */
const WEB_SEARCH_TOOL_IDS = ['web_search', 'deep_search', 'web_fetch'] as const
/** MCP meta-tools, which stand in for every tool on every connected server. */
const MCP_TOOL_IDS = ['search_mcp_tools', 'call_mcp_tool'] as const
export type WorkspaceAgentToolGrant = {
  agentId: string
  allowedToolIds: readonly string[]
  /** The default master agent holds every grant without enumerating them. */
  isDefaultMaster: boolean
}

export type WorkspaceAgentToolingResult = {
  tools: ToolSet
  toolApproval?: McpToolApprovalFn
  toolsContext?: Record<string, unknown>
  /** Tool names exposed this turn, for the audit log. */
  exposedToolIds: string[]
}

/** The effective grant for an agent: the master agent holds everything. */
export function resolveAgentGrant(grant: WorkspaceAgentToolGrant): {
  capabilities: Set<AgentToolCapability>
  overlayToolIds: string[]
} {
  const allowed = grant.isDefaultMaster && grant.allowedToolIds.length === 0
    ? allAgentToolGrantIds()
    : normalizeAgentToolGrant(grant.allowedToolIds)
  return {
    capabilities: agentToolCapabilities(allowed),
    overlayToolIds: overlayToolIdsFromGrant(allowed),
  }
}

/**
 * Removes the tool surfaces the agent was not granted.
 *
 * Overlay tools are already narrowed upstream by `accountAllowedToolIds`, which
 * the act pipeline intersects with its own policy. The surfaces filtered here
 * are the ones assembled by provider paths that carry no stable per-tool id:
 * web search, connected apps, and MCP servers.
 */
export function agentWithheldToolIds(args: {
  capabilities: ReadonlySet<AgentToolCapability>
  integrationToolIds: readonly string[]
}): Set<string> {
  const withheld = new Set<string>()
  if (!args.capabilities.has('web_search')) WEB_SEARCH_TOOL_IDS.forEach((id) => withheld.add(id))
  if (!args.capabilities.has('mcp')) MCP_TOOL_IDS.forEach((id) => withheld.add(id))
  if (!args.capabilities.has('integrations')) args.integrationToolIds.forEach((id) => withheld.add(id))
  return withheld
}

export function applyAgentCapabilityFilter(args: {
  capabilities: ReadonlySet<AgentToolCapability>
  integrationToolIds: readonly string[]
  overlayToolIds: readonly string[]
  tools: ToolSet
}): ToolSet {
  const withheld = agentWithheldToolIds(args)
  if (withheld.size === 0) return args.tools
  return Object.fromEntries(
    Object.entries(args.tools).filter(([toolId]) => !withheld.has(toolId)),
  )
}

/**
 * The tool set for an outside AI app connected over MCP (ChatGPT, Claude, Cursor…).
 * Same pipeline, policy, and capability filter as an agent turn, with no agent behind
 * it: nothing is attributed to an agent, memory is the person's own (so every app
 * they connect shares one memory), and there is no conversation to attach to.
 */
export const EXTERNAL_APP_API_RUN_WAIT_MS = 4 * 60_000

export async function buildExternalAppTooling(args: {
  actorUserId: string
  effectiveModelId: string
  entitlements: Entitlements
  grantToolIds: readonly string[]
  idempotencyKey: string
  paid: boolean
  requestFingerprint: string
  turnId: string
  workspaceId: string
  approvalMode?: 'ask' | 'auto'
}): Promise<WorkspaceAgentToolingResult> {
  const { capabilities, overlayToolIds } = resolveAgentGrant({ agentId: '', allowedToolIds: args.grantToolIds, isDefaultMaster: false })
  const tooling = await prepareActTooling({
    accountAllowedToolIds: overlayToolIds,
    baseUrl: getInternalApiBaseUrl(),
    effectiveModelId: args.effectiveModelId,
    entitlements: args.entitlements,
    grantedToolSurface: true,
    // The MCP route stops at 300 s: leave time to stop and settle a Monid run before the request is cut off.
    apiRunWaitMs: EXTERNAL_APP_API_RUN_WAIT_MS,
    idempotencyKey: args.idempotencyKey,
    mediaToolIntent: null,
    memoryEnabled: true,
    mode: 'chat',
    paid: args.paid,
    preloadTasks: preloadActExternalToolTasks({
      userId: args.actorUserId,
      serverSecret: getInternalApiSecret(),
      workspaceId: args.workspaceId,
    }),
    requestFingerprint: args.requestFingerprint,
    serverSecret: getInternalApiSecret(),
    turnId: args.turnId,
    userId: args.actorUserId,
    workspaceId: args.workspaceId,
  })
  const tools = applyAgentCapabilityFilter({
    capabilities,
    integrationToolIds: tooling.integrationToolIds,
    overlayToolIds: tooling.allowedOverlayToolIds,
    tools: tooling.tools,
  })
  return {
    tools,
    exposedToolIds: Object.keys(tools),
    ...(tooling.toolApproval ? { toolApproval: tooling.toolApproval } : {}),
    ...(tooling.toolsContext ? { toolsContext: tooling.toolsContext } : {}),
  }
}

/**
 * Builds the tool set for a workspace agent turn.
 *
 * Agents run the same pipeline as personal chat rather than a reduced one, so
 * they inherit connected apps, MCP servers, web search, and every future tool
 * automatically. Two things narrow it: the deployment/account/project policy
 * the pipeline already applies, and the agent's own grant.
 *
 * Tools authenticate as the triggering human (`actorUserId`) — the delegate
 * model. The agent's identity rides along on the tool options for attribution
 * and for memory ownership, not for authorization. See internal/develop/tool-catalog.md,
 * "Agent as principal", for the model that replaces this.
 */
export async function buildWorkspaceAgentTooling(args: {
  artifactPublicationAuthority?: ArtifactPublicationAuthority
  accessToken?: string
  approvalMode?: 'ask' | 'auto'
  computerApprovalContext?: 'work' | 'automation'
  /** The thread's computer: computer tools default to it (internal/develop/thread-folders.md). */
  work?: ThreadWork
  actorUserId: string
  agentPrincipalId: string
  conversationId: string
  effectiveModelId: string
  inheritedSharedRoom?: boolean
  /** When the person sent this run's request themselves (`directRequestAt`); read fresh for every tool step. */
  directRequestAt?: number
  entitlements: Entitlements
  grant: WorkspaceAgentToolGrant
  /** Stable per-turn key so a retried turn does not repeat side effects. */
  idempotencyKey: string
  latestUserText?: string
  /** Personal items the asking message included on purpose; reachable even in a room others can read. */
  includedItemIds?: readonly string[]
  memoryEnabled: boolean
  /** The agent whose memories this turn saves; `memoryOwnerForPlace` picks the owner from the room. */
  memoryAgent: MemoryPlaceAgent
  paid: boolean
  requestFingerprint: string
  /** Offer the lookup tools for this run's own thread. Set only from the message that started the run. */
  threadHistory?: { threadRootMessageId?: string }
  turnId: string
  workspaceId: string
}): Promise<WorkspaceAgentToolingResult> {
  const { capabilities, overlayToolIds } = resolveAgentGrant(args.grant)
  // The room rule: in a room others can read, the summoner's private reach is withheld (see `prepareActTooling`).
  const [localSharedRoom, assignedTaskId] = await Promise.all([
    resolveSharedRoom({
      actorUserId: args.actorUserId,
      conversationId: args.conversationId,
      workspaceId: args.workspaceId,
    }),
    findAssignedTaskId({
      actorUserId: args.actorUserId,
      agentPrincipalId: args.agentPrincipalId,
      conversationId: args.conversationId,
      workspaceId: args.workspaceId,
    }),
  ])
  const sharedRoom = Boolean(args.inheritedSharedRoom || localSharedRoom)
  // An assigned task's thread carries the tools to work that task, scoped to it below.
  const assignmentToolIds = assignedTaskId ? assignedTaskToolIdsToAdd(overlayToolIds) : []
  // The Local computer group applies to a thread its owner set to run on their own computer. It is separate from
  // the Cloud computer group, so an agent without a cloud machine can still work locally.
  // Never in a room others can read: a person's own computer is theirs alone.
  const localThreadToolIds = sharedRoom ? [] : localThreadComputerToolIds(args.work, capabilities)
  const tooling = await prepareActTooling({
    accessToken: args.accessToken,
    // The agent's overlay grant enters as account policy, which the pipeline
    // only ever intersects — so a grant can never widen what the workspace
    // already allows.
    accountAllowedToolIds: [...overlayToolIds, ...assignmentToolIds, ...localThreadToolIds],
    agentId: args.grant.agentId,
    agentPrincipalId: args.agentPrincipalId,
    baseUrl: getInternalApiBaseUrl(),
    conversationId: args.conversationId,
    approvalMode: args.approvalMode ?? 'ask',
    computerApprovalContext: args.computerApprovalContext,
    ...(args.work?.computer?.kind === 'mac'
      ? { computerTarget: 'local' as const, localEnvironmentId: args.work.computer.environmentId }
      : args.work?.computer?.kind === 'cloud' ? { computerTarget: 'cloud' as const } : {}),
    effectiveModelId: args.effectiveModelId,
    entitlements: args.entitlements,
    idempotencyKey: args.idempotencyKey,
    artifactPublicationAuthority: args.artifactPublicationAuthority,
    latestUserText: args.latestUserText,
    ...(args.includedItemIds?.length ? { includedItemIds: args.includedItemIds } : {}),
    mediaToolIntent: null,
    memoryEnabled: args.memoryEnabled,
    memoryOwnerId: memoryOwnerForPlace({
      actorUserId: args.actorUserId, agent: args.memoryAgent, workspaceContext: sharedRoom,
    }),
    mode: 'chat',
    paid: args.paid,
    preloadTasks: preloadActExternalToolTasks({
      userId: args.actorUserId,
      accessToken: args.accessToken,
      serverSecret: getInternalApiSecret(),
      workspaceId: args.workspaceId,
      approvalMode: args.approvalMode ?? 'ask',
      computerApprovalContext: args.computerApprovalContext,
    }),
    requestFingerprint: args.requestFingerprint,
    serverSecret: getInternalApiSecret(),
    sharedRoom,
    ...(args.threadHistory ? { threadHistory: args.threadHistory } : {}),
    ...(args.directRequestAt === undefined ? {} : { directRequestAt: args.directRequestAt }),
    turnId: args.turnId,
    userId: args.actorUserId,
    workspaceId: args.workspaceId,
  })

  const filtered = applyAgentCapabilityFilter({
    capabilities,
    integrationToolIds: tooling.integrationToolIds,
    overlayToolIds: tooling.allowedOverlayToolIds,
    tools: tooling.tools,
  })
  const scoped = assignedTaskId
    ? scopeAssignedTaskTools(filtered, { taskId: assignedTaskId, addedToolIds: assignmentToolIds })
    : filtered
  // A thread that doesn't use one of the person's computers yet asks before a call first reaches it.
  const tools = !sharedRoom && args.computerApprovalContext === 'work' && args.work?.computer?.kind !== 'mac'
    && capabilities.has('local_computer')
    ? askBeforeFirstComputerUse(scoped, {
      cloudByDefault: COMPUTER_TOOL_IDS.some(id => overlayToolIds.includes(id)) || args.work?.computer?.kind === 'cloud',
      conversationId: args.conversationId, userId: args.actorUserId, workspaceId: args.workspaceId,
    })
    : scoped

  logger.info('[workspace-agent] tools', {
    agentId: args.grant.agentId,
    assignedTask: Boolean(assignedTaskId),
    capabilities: [...capabilities].join(',') || '(none)',
    conversationId: args.conversationId,
    exposedToolCount: Object.keys(tools).length,
    sharedRoom,
    overlayToolIds: tooling.allowedOverlayToolIds.join(',') || '(none)',
  })

  return {
    tools,
    exposedToolIds: Object.keys(tools),
    ...(tooling.toolApproval ? { toolApproval: tooling.toolApproval } : {}),
    ...(tooling.toolsContext ? { toolsContext: tooling.toolsContext } : {}),
  }
}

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
      .catch((error: unknown) => logger.warn('[workspace-agent] could not remember the allowed computer', { error })),
  }
}
