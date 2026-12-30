/** Turns each resource's own archived rows into rows of one Archived list. Shared by the web and the phone. */
import {
  automationHref,
  fileTreeRouteView,
  getAutomationDisplayName,
  type AutomationSummary,
  type FileTreeEntry,
  type McpServerSummary,
  type SkillSummary,
  type WorkItem,
} from '@overlay/app-core'
import type { WorkspaceAgentDirectoryItem, WorkspaceArchivedAgentThread } from '@overlay/workspace-contracts'
import { archivedItemKey, type ArchivedItem } from './archived-items'

type ScopedFields = { archivedFromScope?: 'personal' | 'workspace'; scope?: 'personal' | 'workspace'; archivedAt?: number }
const scopeOf = (row: ScopedFields) => row.archivedFromScope ?? row.scope ?? 'personal'

export type ArchivedConversationRow = {
  _id: string
  title?: string | null
  conversationType?: string
  scope?: 'personal' | 'workspace'
  workspaceId?: string
  archivedAt?: number
  lastModified?: number
}

/** Archived channels and direct messages (archiving is per person); personal AI chats come from the native chat list. */
export function archivedRooms(rows: readonly ArchivedConversationRow[]): ArchivedItem[] {
  return rows.map((row) => ({
    key: archivedItemKey('chat', row._id),
    kind: 'chat' as const,
    category: 'chats' as const,
    id: row._id,
    name: row.title?.trim() || 'Untitled conversation',
    detail: row.conversationType === 'channel' ? 'Channel' : row.conversationType === 'dm' ? 'Direct message' : undefined,
    scope: row.scope ?? 'personal',
    workspaceId: row.workspaceId,
    archivedAt: row.archivedAt,
    conversationType: row.conversationType,
    href: `/app/archived?id=${encodeURIComponent(row._id)}`,
  }))
}

/** Archived files, folders and notes; a folder's contents are archived with it, so only the top of each subtree shows. */
export function archivedFiles(rows: readonly (FileTreeEntry & ScopedFields)[]): ArchivedItem[] {
  const present = new Set(rows.map((row) => row._id))
  return rows
    .filter((file) => !file.parentId || !present.has(file.parentId))
    .map((file): ArchivedItem => {
      const isFolder = file.type === 'folder'
      const kind = isFolder ? 'folder' : fileTreeRouteView(file) === 'note' ? 'note' : 'file'
      return {
        key: archivedItemKey(kind, file._id),
        kind,
        category: 'files',
        id: file._id,
        name: file.name,
        scope: scopeOf(file),
        archivedAt: file.archivedAt,
      }
    })
}

/** An archived Extensions > Apps row: everything but its HTML. */
export type ArchivedAppRow = ScopedFields & { _id: string; name: string; description?: string }

export function archivedExtensions(
  skills: readonly SkillSummary[],
  servers: readonly McpServerSummary[],
  apps: readonly ArchivedAppRow[] = [],
): ArchivedItem[] {
  return [
    ...skills.map((skill): ArchivedItem => ({
      key: archivedItemKey('skill', skill._id),
      kind: 'skill',
      category: 'extensions',
      id: skill._id,
      name: skill.name,
      detail: skill.description,
      scope: scopeOf(skill),
      archivedAt: skill.archivedAt,
    })),
    ...servers.map((server): ArchivedItem => ({
      key: archivedItemKey('mcp-server', server._id),
      kind: 'mcp-server',
      category: 'extensions',
      id: server._id,
      name: server.name,
      detail: server.description,
      scope: scopeOf(server),
      archivedAt: server.archivedAt,
    })),
    ...apps.map((app): ArchivedItem => ({
      key: archivedItemKey('app', app._id),
      kind: 'app',
      category: 'extensions',
      id: app._id,
      name: app.name,
      detail: app.description || undefined,
      scope: scopeOf(app),
      archivedAt: app.archivedAt,
    })),
  ]
}

export function archivedAutomations(rows: readonly AutomationSummary[]): ArchivedItem[] {
  return rows.map((automation) => ({
    key: archivedItemKey('automation', automation._id),
    kind: 'automation' as const,
    category: 'automations' as const,
    id: automation._id,
    name: getAutomationDisplayName(automation),
    scope: scopeOf(automation),
    archivedAt: automation.archivedAt,
    href: automationHref(automation),
  }))
}

/** Archived tasks. A task archived together with its parent shows only under that parent's row. */
export function archivedWork(archived: readonly WorkItem[]): ArchivedItem[] {
  const byId = new Map(archived.map((task) => [task.id, task]))
  return archived
    .filter((task) => {
      const parent = task.parentId ? byId.get(task.parentId) : undefined
      return !parent || parent.archivedAt !== task.archivedAt
    })
    .map((task): ArchivedItem => ({
      key: archivedItemKey('work-item', task.id),
      kind: 'work-item',
      category: 'work',
      id: task.id,
      name: task.title,
      scope: task.archivedFromScope ?? task.scope,
      archivedAt: task.archivedAt ?? undefined,
    }))
}

/** Archived agents, and the threads archived on their own (an agent stays live when only a thread is archived). */
export function archivedAgents(agents: readonly WorkspaceAgentDirectoryItem[], threads: readonly WorkspaceArchivedAgentThread[]): ArchivedItem[] {
  return [
    ...agents
      .filter((agent) => Boolean(agent.archivedAt))
      .map((agent): ArchivedItem => ({
        key: archivedItemKey('agent', agent.id),
        kind: 'agent',
        category: 'agents',
        id: agent.id,
        name: agent.name,
        detail: agent.description || undefined,
        scope: agent.visibility === 'creator' ? 'personal' : 'workspace',
        archivedAt: agent.archivedAt,
      })),
    ...threads.map((thread): ArchivedItem => ({
      key: archivedItemKey('agent-thread', thread.conversationId),
      kind: 'agent-thread',
      category: 'agents',
      id: thread.conversationId,
      name: thread.title,
      detail: `Thread with ${thread.agentName}${thread.agentArchived ? ' (archived)' : ''}`,
      scope: null,
      archivedAt: thread.archivedAt,
      agentId: thread.agentId,
      agentArchived: thread.agentArchived,
    })),
  ]
}
