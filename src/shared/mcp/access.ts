/**
 * What another AI app (ChatGPT, Claude, Cursor, a local agent) may do in a
 * workspace once the person connects it to Overlay's MCP server. Each level is a
 * tool grant in the same shape an Overlay agent holds (tool ids and capability
 * grants), so the connected app gets the same tools through the same pipeline and
 * policy as an Overlay agent with that grant: a level can narrow what the
 * workspace allows, never widen it.
 */
import { AGENT_TOOL_GROUPS, normalizeAgentToolGrant, toolIdsForEnabledGroups } from '@/shared/agents/tool-groups'

export const MCP_ACCESS_LEVELS = ['read', 'write', 'full', 'admin'] as const
export type McpAccessLevel = (typeof MCP_ACCESS_LEVELS)[number]

/** Each level holds everything the levels before it do. */
export function mcpAccessAtLeast(access: McpAccessLevel, needed: McpAccessLevel): boolean {
  return MCP_ACCESS_LEVELS.indexOf(access) >= MCP_ACCESS_LEVELS.indexOf(needed)
}

/** Admin runs the workspace, so only the people who run it (owners and admins) may hand it to an app. */
export function canGrantMcpAccess(access: McpAccessLevel, role: string): boolean {
  return access !== 'admin' || role === 'owner' || role === 'admin'
}

export const MCP_ACCESS_LABEL: Record<McpAccessLevel, string> = {
  read: 'Read only',
  write: 'Read and write',
  full: 'Everything',
  admin: 'Admin',
}

export const MCP_ACCESS_DESCRIPTION: Record<McpAccessLevel, string> = {
  read: 'Search and read your memory, files, notes, and tasks. Nothing is changed or spent.',
  write: 'Read, plus create and edit tasks, notes, files, memory, skills, and apps, and search the web.',
  full: 'Write, plus automations, connected apps, your MCP servers, media generation, paid data and APIs, and asking agents. Never editing agents or computers.',
  admin: 'Everything, plus running the workspace: inviting people, channels, creating agents, and plan changes. Role changes and removals wait for your approval in Overlay, and you pay in Overlay.',
}

/** Tools that only read. Group membership alone cannot express "read": a group mixes both. */
const READ_TOOL_IDS = [
  'search_memory', 'search_messages', 'list_chats', 'read_chat',
  'search_knowledge', 'search_in_files', 'list_files', 'read_file',
  'list_notes', 'get_note',
  'list_skills', 'find_skills', 'load_skill',
  'list_apps', 'get_app',
  'list_automations',
  'list_tasks', 'get_task',
] as const

const WRITE_GROUP_IDS = ['memory', 'files', 'skills', 'apps', 'web_search', 'tasks'] as const

/** Admin adds these to Everything: an app that runs the workspace may create and edit its agents. */
export const MCP_ADMIN_TOOL_IDS: readonly string[] = ['create_agent', 'update_agent']

/** Never offered to an outside app: it has its own machine, and these need an Overlay conversation to act on. */
export const MCP_EXTERNAL_WITHHELD_TOOL_IDS: readonly string[] = [
  'present_generated_ui',
  // The person's own browser is used only from Overlay.
  'chrome_browser',
  'draft_skill_from_chat',
  'draft_automation_from_chat',
  // Changing agents would let an outside app rewrite what Overlay's own agents may do. Admin access allows it.
  'create_agent',
  'update_agent',
  // Posting is something an agent does in a conversation it is part of. An outside app can still ask an agent.
  'post_message',
  // Accepting or excluding an assignment's result belongs to the Chief's native Harness run that made it.
  'resolve_assignment',
  // Moving to Workspace is one-way and archiving hides an item from everyone; both are asked for in Overlay, and these
  // reach automations, which only Everything access may change.
  'move_to_workspace',
  'archive_item',
  'restore_item',
]

/** What an outside app does not get at this level. */
export function mcpExternalWithheldToolIds(access: McpAccessLevel): readonly string[] {
  return access === 'admin' ? MCP_EXTERNAL_WITHHELD_TOOL_IDS.filter((id) => !MCP_ADMIN_TOOL_IDS.includes(id)) : MCP_EXTERNAL_WITHHELD_TOOL_IDS
}

/**
 * A thread on this computer is the person's own Overlay thread, so it gets almost everything a cloud thread does. It
 * still cannot show generated UI or drafts, or resolve a Chief's assignment. The person's own Chrome is added separately,
 * only for a turn they started themselves (`src/server/mcp/private-thread-browser.ts`).
 */
export const PRIVATE_THREAD_WITHHELD_TOOL_IDS: readonly string[] = [
  'present_generated_ui',
  'draft_skill_from_chat',
  'draft_automation_from_chat',
  'resolve_assignment',
]

/**
 * Tools a thread on this computer may call only after the person allows that call. The Agent Host keeps the same list
 * (`OVERLAY_TOOLS_THAT_ASK`) and asks before each one.
 */
export const PRIVATE_THREAD_ASK_FIRST_TOOL_IDS: readonly string[] = [
  'post_message', 'create_agent', 'update_agent', 'move_to_workspace', 'archive_item', 'restore_item',
]

/**
 * Where each Overlay tool group stands over MCP, for the two ways Overlay is offered as an MCP server.
 * A group is either exposed (its tools reach the client, at the access levels above) or withheld for
 * a stated reason. `src/server/mcp/mcp-coverage.test.ts` fails when a group is added to
 * `AGENT_TOOL_GROUPS` without being placed here, so a new capability cannot silently miss MCP.
 */
export type McpGroupCoverage = { exposed: true } | { exposed: false; reason: string }

export const MCP_GROUP_COVERAGE: {
  /** Connected user-owned agents (Claude Code, Codex, …), grant-limited per agent. */
  connectedAgents: Record<string, McpGroupCoverage>
  /** Outside AI apps (ChatGPT, Claude, Cursor…) at the Everything level. */
  externalApps: Record<string, McpGroupCoverage>
} = {
  connectedAgents: {
    memory: { exposed: true }, files: { exposed: true }, web_search: { exposed: true },
    integrations: { exposed: true }, mcp: { exposed: true }, skills: { exposed: true }, apps: { exposed: true },
    automations: { exposed: true }, media: { exposed: true }, agents: { exposed: true }, tasks: { exposed: true },
    apis: { exposed: true },
    code_mode: { exposed: false, reason: 'Code Mode requires review of the exact program in an Overlay agent thread.' },
    computer: { exposed: false, reason: 'The agent already runs on a machine of its own; a second computer would only duplicate it.' },
    browser: { exposed: false, reason: 'A person\'s own browser, with their sign-ins, is used only from their own Overlay chats and threads.' },
    local_computer: { exposed: false, reason: 'A person\'s own computer is used only by a thread they run on it in Overlay, never by an agent on another machine.' },
  },
  externalApps: {
    memory: { exposed: true }, files: { exposed: true }, web_search: { exposed: true },
    integrations: { exposed: true }, mcp: { exposed: true }, skills: { exposed: true }, apps: { exposed: true },
    automations: { exposed: true }, media: { exposed: true },
    // Asking agents is offered; creating and editing them is withheld per tool below Admin (MCP_EXTERNAL_WITHHELD_TOOL_IDS).
    agents: { exposed: true },
    tasks: { exposed: true },
    apis: { exposed: true },
    code_mode: { exposed: false, reason: 'Code Mode requires review of the exact program in an Overlay agent thread.' },
    computer: { exposed: false, reason: 'A paid desktop that belongs to the person\'s agents, not something an outside app should start.' },
    browser: { exposed: false, reason: 'A person\'s own browser, with their sign-ins, is used only from their own Overlay chats and threads.' },
    local_computer: { exposed: false, reason: 'A person\'s own computer is used only by a thread they run on it in Overlay, which an outside app does not have.' },
  },
}

/**
 * The access level an agent's saved tool grant amounts to: `none` when it holds no tools, a level when it matches
 * one exactly, `custom` for anything else (set before levels existed, or by hand).
 */
export function mcpAccessForGrant(allowedToolIds: readonly string[]): McpAccessLevel | 'none' | 'custom' {
  if (allowedToolIds.length === 0) return 'none'
  // Read as the tools a grant is understood to hold, so a level saved before a tool joined it still reads as that level.
  const held = new Set(normalizeAgentToolGrant(allowedToolIds))
  // Highest level whose grant is exactly what is held.
  for (const level of [...MCP_ACCESS_LEVELS].reverse()) {
    const grant = mcpToolGrantFor(level)
    if (grant.length === held.size && grant.every((id) => held.has(id))) return level
  }
  return 'custom'
}

export function isMcpAccessLevel(value: unknown): value is McpAccessLevel {
  return typeof value === 'string' && (MCP_ACCESS_LEVELS as readonly string[]).includes(value)
}

/** The tool grant for an access level. */
export function mcpToolGrantFor(access: McpAccessLevel): string[] {
  if (access === 'read') return [...READ_TOOL_IDS]
  // Every level contains the one below it, including read tools whose group is not otherwise granted.
  if (access === 'write') return [...new Set([...READ_TOOL_IDS, ...toolIdsForEnabledGroups(new Set(WRITE_GROUP_IDS))])]
  if (access === 'admin') return [...mcpToolGrantFor('full'), ...MCP_ADMIN_TOOL_IDS]
  // Asking agents is part of Everything; creating or editing them is Admin.
  return toolIdsForEnabledGroups(new Set(AGENT_TOOL_GROUPS.map((group) => group.id).filter(id => MCP_GROUP_COVERAGE.externalApps[id]?.exposed)))
    .filter((id) => id !== 'create_agent' && id !== 'update_agent')
}
