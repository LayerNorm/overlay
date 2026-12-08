import type { LocalThread } from '@overlay/desktop-bridge'

export type { LocalThread }

/** What a private thread needs from its agent: the instructions the person gave it and how it looks. */
export type WorkspaceAgentLike = {
  id: string
  name: string
  description?: string
  instructions?: string
  /** The agent's model in Overlay's catalog; a private thread runs it with the person's key. */
  modelId: string
  /** Its tool grant; MCP servers in it bring this computer's local MCP servers into private threads. */
  allowedToolIds?: string[]
  harness?: string
  /** Its saved Permissions: `auto` runs actions on this computer without asking. */
  permissionMode?: string
  avatarColor?: string
  avatarShape?: string
  agentRole?: string
  isDefault?: boolean
}
