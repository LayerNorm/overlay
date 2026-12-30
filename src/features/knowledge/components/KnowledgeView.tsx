'use client'

// Web host adapter: Next routing and browser transport stay at the platform
// boundary while presentation lives in @overlay/modules-react.
import { isEditableType } from '@/shared/files/file-viewer-types'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import {
  type KnowledgeFile,
  type KnowledgeFileNode,
} from '@overlay/app-core'
import {
  KnowledgeBulkActionsContext,
  KnowledgeCreateAccessContext,
  KnowledgeRowActionsContext,
  KnowledgeRowMenuContext,
  SharedKnowledgeSurface,
  type SharedKnowledgeFilePort,
  type KnowledgeBulkSelection,
  type SharedKnowledgeRouteState,
} from '@overlay/modules-react/knowledge'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { ReactNode } from 'react'
import { useCallback, useMemo, useTransition } from 'react'
import { usePanelListView, usePanelScope } from '@/hooks/use-panel-scope'
import { useFileTree, useFileTreeCommands } from '@/hooks/use-file-tree'
import { useFileMenu } from '@/components/menus/useFileMenu'
import { ScopeItemActions } from '@/components/layout/ScopeItemActions'
import { ScopeBulkActions } from '@/components/layout/ScopeBulkActions'
import { useWorkspaceCreateAccess } from '@/hooks/use-workspace-create-access'
import { newItemScope } from '@/shared/workspaces/panel-scope'
import { createWebKnowledgeSurfaceAdapters } from '../adapters/webKnowledgeSurfaceAdapters'
import { uploadWebFile } from '../adapters/webKnowledgeFilePort'

const NO_FILES: KnowledgeFile[] = []

export default function KnowledgeView({
  userId: _userId,
  mode = 'knowledge',
  initialFiles,
  renderFileViewer,
}: {
  userId: string
  mode?: 'knowledge' | 'files'
  initialFiles?: KnowledgeFileNode[]
  renderFileViewer(props: { file: KnowledgeFileNode; name: string; content: string; url?: string }): ReactNode
}) {
  void _userId
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [queryPending, startQueryTransition] = useTransition()

  const route = useMemo<SharedKnowledgeRouteState>(() => ({
    file: searchParams?.get('file') ?? null,
    memory: searchParams?.get('memory') ?? null,
    folder: searchParams?.get('folder') ?? null,
    view: searchParams?.get('view') ?? null,
    layout: searchParams?.get('layout') ?? null,
    outputFilter: searchParams?.get('out') ?? null,
  }), [searchParams])

  const updateQuery = useCallback((updates: Record<string, string | null | undefined>) => {
    const params = new URLSearchParams(searchParams?.toString() ?? '')
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === undefined || value === '') params.delete(key)
      else params.set(key, value)
    }
    const query = params.toString()
    const nextUrl = query ? `${pathname}?${query}` : pathname
    startQueryTransition(() => {
      if (mode === 'files') window.history.pushState(null, '', nextUrl)
      else router.push(nextUrl)
    })
  }, [mode, pathname, router, searchParams])

  // The Files page shows one scope at a time (Personal or Workspace), the same one as the secondary panel.
  const scope = usePanelScope()
  const listView = usePanelListView()
  // Nothing is added to a Workspace its admin restricted.
  const { canCreate } = useWorkspaceCreateAccess()
  const canAdd = canCreate('content', newItemScope(scope) ?? 'personal')

  const liveFiles = useFileTree(listView)
  const commands = useFileTreeCommands()
  const adapters = useMemo(() => createWebKnowledgeSurfaceAdapters({
    commands,
    navigate: (url, options) => options?.replace ? router.replace(url) : router.push(url),
    getScope: () => scope,
  }), [commands, router, scope])

  const files = useMemo<SharedKnowledgeFilePort>(() => ({
    async saveContent(fileId, content) {
      return (await overlayAppClient.files.updateResponse({ fileId, textContent: content })).ok
    },
    upload: (file, parentId) => uploadWebFile(file, parentId, newItemScope(scope)),
    isEditable: isEditableType,
    contentUrl(file) {
      return file.downloadUrl || file.isStorageBacked
        ? `/api/v1/files/${file._id}/content`
        : undefined
    },
  }), [scope])

  // Move and Archive on a hovered row. The live list drops the item; an open file closes when it leaves the list.
  const renderRowActions = useCallback((node: KnowledgeFileNode, place?: 'row' | 'header') => (
    <ScopeItemActions kind="content" resource="files" item={node} variant={place === 'header' ? 'header' : 'icons'} />
  ), [])

  const { menuFor } = useFileMenu(liveFiles ?? NO_FILES)
  const rowMenu = useCallback((node: KnowledgeFileNode) => menuFor(node._id), [menuFor])

  const renderBulkActions = useCallback(({ nodes, afterChange }: KnowledgeBulkSelection) => (
    <ScopeBulkActions
      kind="content"
      resource="files"
      items={nodes}
      onDone={(_changedIds, all) => {
        // The changed items left this list; when every one did, select mode ends too.
        if (all) afterChange()
      }}
    />
  ), [])

  return (
    <KnowledgeCreateAccessContext.Provider value={canAdd}>
    <KnowledgeRowMenuContext.Provider value={rowMenu}>
    <KnowledgeRowActionsContext.Provider value={renderRowActions}>
    <KnowledgeBulkActionsContext.Provider value={renderBulkActions}>
      <SharedKnowledgeSurface
        // A new scope is a different list: start it fresh rather than patching the old one.
        key={scope}
        mode={mode}
        // The server renders the Personal list, so it only seeds that scope.
        initialFiles={scope === 'personal' ? initialFiles : undefined}
        liveFiles={liveFiles as KnowledgeFileNode[] | null | undefined}
        route={route}
        queryPending={queryPending}
        onUpdateQuery={updateQuery}
        adapters={adapters}
        files={files}
        renderFileViewer={renderFileViewer}
      />
    </KnowledgeBulkActionsContext.Provider>
    </KnowledgeRowActionsContext.Provider>
    </KnowledgeRowMenuContext.Provider>
    </KnowledgeCreateAccessContext.Provider>
  )
}
