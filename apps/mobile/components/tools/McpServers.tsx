import React, { useState } from 'react'
import { useRouter } from 'expo-router'
import type { McpServerSummary } from '@overlay/app-core'
import { MCP_CATALOG, normalizeMcpServerUrl, type McpCatalogEntry } from '@overlay/app-core/extensions'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useLiveWorkspaceId, type ExtensionView } from '../../hooks/useExtensions'
import { useTheme } from '../../hooks/useTheme'
import { signInToMcpServer } from '../../lib/mcpSignIn'
import { api } from '../../services/convexClient'
import { createMcpServer, updateMcpServer } from '../../services/integrationsService'
import { ResourceState } from '../knowledge/ResourceViews'
import { Group, GroupRow } from '../ui/Grouped'
import { NativePageSheet } from '../ui/NativePageSheet'
import { SkeletonRows } from '../ui/Skeleton'
import { primeRecord } from './ExtensionForms'
import { AddRow, SwitchRow } from './ExtensionRows'
import { McpDetailSheet, needsSignIn } from './McpDetailSheet'

const address = (url: string | undefined) => (url ? normalizeMcpServerUrl(url) : '')

function detailOf(server: McpServerSummary): string {
  if (needsSignIn(server)) return 'Needs sign-in'
  if (server.toolCatalogError) return 'Could not connect'
  if (server.toolCatalogCount) return `${server.toolCatalogCount} ${server.toolCatalogCount === 1 ? 'tool' : 'tools'}`
  return server.description || server.url || ''
}

/** Saves a well-known server and, when it has a sign-in page, opens it. Closing that page keeps the server, waiting. */
async function connect(entry: McpCatalogEntry): Promise<void> {
  const { id } = await createMcpServer({ name: entry.name, description: entry.description, transport: entry.transport, url: entry.url, authType: entry.authType, enabled: true })
  if (entry.authType === 'oauth') await signInToMcpServer(id)
}

/** Servers that give Overlay more tools: yours, well-known ones, or one by its address. */
export function McpServers({ view, canAdd }: { view: ExtensionView; canAdd: boolean }) {
  const { theme } = useTheme()
  const router = useRouter()
  const workspaceId = useLiveWorkspaceId()
  const [openId, setOpenId] = useState<string | null>(null)
  const live = useLiveResource(api.integrations.mcpBrowse.servers, workspaceId ? { workspaceId, view } : null)
  if (live.error || live.data === null) return <ResourceState theme={theme} error="Could not load your servers." onRetry={live.retry} />
  if (!live.data) return <SkeletonRows rows={5} />
  const servers = live.data as Array<McpServerSummary & { canEdit: boolean }>
  const open = servers.find(server => server._id === openId) ?? null
  const popular = MCP_CATALOG.filter(entry => !servers.some(server => address(server.url) === address(entry.url)))
  return (
    <>
      {servers.length ? (
        <Group label="Yours" inset={16}>
          {servers.map(server => (
            <SwitchRow key={server._id} title={server.name || 'Untitled'} detail={detailOf(server)} on={server.enabled !== false} disabled={!server.canEdit}
              onChange={enabled => updateMcpServer(server._id, { enabled })} onOpen={() => setOpenId(server._id)} />
          ))}
        </Group>
      ) : null}
      {canAdd ? (
        <>
          <Group hint={servers.length ? undefined : 'An MCP server gives Overlay more tools, from a company or from your own team.'}>
            <GroupRow symbol="plus" title="Add by address" chevron={false} onPress={() => router.push('/mcp-edit')} />
          </Group>
          {popular.length ? (
            <Group label="Popular" inset={16}>
              {popular.map(entry => <AddRow key={entry.id} title={entry.name} detail={entry.description} action="Connect" failed={`${entry.name} did not connect`} onAdd={() => connect(entry)} />)}
            </Group>
          ) : null}
        </>
      ) : null}
      <NativePageSheet title={open?.name || 'MCP server'} visible={Boolean(open)} onClose={() => setOpenId(null)}>
        {open ? (
          <McpDetailSheet server={open} onClose={() => setOpenId(null)} onEdit={() => { primeRecord(open); setOpenId(null); router.push({ pathname: '/mcp-edit', params: { id: open._id } }) }} />
        ) : null}
      </NativePageSheet>
    </>
  )
}
