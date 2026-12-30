import { useCallback, useMemo, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { archivedAgents, archivedAutomations, archivedExtensions, archivedFiles, archivedRooms, archivedWork, type ArchivedConversationRow } from '../../../src/shared/archive/archived-rows'
import { deleteArchived, restoreArchived } from '../../../src/shared/archive/archived-actions'
import type { ArchivedItem } from '../../../src/shared/archive/archived-items'
import { api } from '../services/convexClient'
import { loadArchivedChats } from '../services/chatStorage'
import { unarchiveConversation } from '../services/conversationActionsService'
import { deleteMiniApp } from '../services/miniAppsService'
import { mobileOverlayAppClient } from '../services/overlayClient'
import { useLiveResource } from './useLiveResource'
import { useLiveWorkspaceId } from './useExtensions'

/**
 * Everything archived that the person may see: chats, channels, files, agents and their threads, skills, servers,
 * mini-apps, automations and tasks. Live, except chats, which load each time the page opens. `items` is null until
 * all of it has answered; a source that is turned off or unreachable is left out, and `missing` says one could not load.
 */
export function useArchived() {
  const workspaceId = useLiveWorkspaceId()
  const args = workspaceId ? { workspaceId } : null
  const archived = workspaceId ? { workspaceId, view: 'archived' as const } : null
  const files = useLiveResource(api.files.browse.list, archived)
  const skills = useLiveResource(api.integrations.skillsBrowse.list, archived)
  const servers = useLiveResource(api.integrations.mcpBrowse.servers, archived)
  const apps = useLiveResource(api.apps.appsBrowse.list, archived)
  const automations = useLiveResource(api.automations.browse.list, archived ? { ...archived, includeAgentBound: true } : null)
  const work = useLiveResource(api.work.browse.list, archived)
  const agents = useLiveResource(api.agents.directory.list, args ? { ...args, includeArchived: true } : null)
  const threads = useLiveResource(api.agents.threads.archived, args)
  const [chats, setChats] = useState<{ workspaceId: string; rows: ArchivedConversationRow[]; failed: boolean } | null>(null)

  useFocusEffect(useCallback(() => {
    if (!workspaceId) return
    let active = true
    loadArchivedChats().then(
      rows => { if (active) setChats({ workspaceId, failed: false, rows: rows.map(chat => ({ _id: chat.id, title: chat.title, conversationType: chat.conversationType ?? 'personal', archivedAt: chat.archivedAt })) }) },
      () => { if (active) setChats({ workspaceId, failed: true, rows: [] }) },
    )
    return () => { active = false }
  }, [workspaceId]))

  const sources = [files, skills, servers, apps, automations, work, agents, threads]
  const waiting = !workspaceId || chats?.workspaceId !== workspaceId || sources.some(source => source.loading)
  const items = useMemo<ArchivedItem[] | null>(() => waiting ? null : [
    ...archivedRooms(chats?.rows ?? []),
    ...archivedFiles((files.data ?? []) as Parameters<typeof archivedFiles>[0]),
    ...archivedExtensions((skills.data ?? []) as Parameters<typeof archivedExtensions>[0], (servers.data ?? []) as Parameters<typeof archivedExtensions>[1], apps.data ?? []),
    ...archivedAutomations((automations.data ?? []) as Parameters<typeof archivedAutomations>[0]),
    ...archivedWork((work.data ?? []) as Parameters<typeof archivedWork>[0]),
    ...archivedAgents((agents.data?.agents ?? []) as Parameters<typeof archivedAgents>[0], threads.data ?? []),
  ], [agents.data, apps.data, automations.data, chats, files.data, servers.data, skills.data, threads.data, waiting, work.data])

  const forget = (item: ArchivedItem) => {
    if (item.kind === 'chat') setChats(current => current && { ...current, rows: current.rows.filter(row => row._id !== item.id) })
  }
  return {
    items,
    /** For how an archived agent looks. */
    agents: agents.data?.agents ?? [],
    missing: Boolean(chats?.failed) || sources.some(source => source.error),
    restore: async (item: ArchivedItem) => {
      if (item.kind === 'chat') await unarchiveConversation(item.id)
      else await restoreArchived(mobileOverlayAppClient, item, workspaceId)
      forget(item)
    },
    remove: async (item: ArchivedItem) => {
      await deleteArchived(mobileOverlayAppClient, item, workspaceId, deleteMiniApp)
      forget(item)
    },
  }
}
