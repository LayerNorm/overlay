'use client'

import { useCallback } from 'react'
import { Download, Folder, FolderInput, Link2, Pencil, Share2 } from 'lucide-react'
import { canMoveFileInTree, fileTreeRouteView, type FileTreeEntry, type KnowledgeFile } from '@overlay/app-core'
import { toast, type MenuGroups } from '@overlay/ui/primitives'
import { renameItem, shareItem } from '@/components/dialogs/item-dialogs'
import { useAuth } from '@/contexts/AuthContext'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useFileTreeCommands } from '@/hooks/use-file-tree'
import { usePanelScope } from '@/hooks/use-panel-scope'
import { useWorkspaceHref } from '@/hooks/use-workspace-href'
import { copyLink } from '@/shared/app/copy-link'
import { withPanelScope } from '@/shared/workspaces/panel-scope'
import { useScopeMenu } from './scope-menu'

const failed = (fallback: string) => (error: unknown) => { toast.error(error instanceof Error && !error.message.includes('[CONVEX') ? error.message : fallback) }

/** Where a file, note or folder opens. */
export function useFileHref() {
  const scope = usePanelScope()
  const buildWorkspaceHref = useWorkspaceHref()
  return useCallback((file: FileTreeEntry) => {
    const [page, param] = file.type === 'folder' ? ['files', 'folder'] : fileTreeRouteView(file) === 'note' ? ['notes', 'id'] : ['files', 'file']
    return buildWorkspaceHref(null, `/app/${page}?${withPanelScope(new URLSearchParams({ [param!]: file._id }), scope)}`, scope)
  }, [buildWorkspaceHref, scope])
}

function download(file: KnowledgeFile) {
  const link = document.createElement('a')
  link.href = `/api/v1/files/${file._id}/content`
  link.download = file.name
  link.click()
}

/** What right-clicking a file, note or folder offers, in the sidebar and on the Files page. */
export function useFileMenu(files: readonly KnowledgeFile[]) {
  const { user } = useAuth()
  const { activeWorkspaceId } = useWorkspace()
  const { rename, move } = useFileTreeCommands()
  const hrefFor = useFileHref()
  const scopeMenu = useScopeMenu('files')

  const saveName = useCallback((id: string, name: string) => {
    void rename(id, name).catch(failed('Could not rename this.'))
  }, [rename])

  /** `startRename` edits the name in its row; without it a dialog asks. */
  const menuFor = useCallback((id: string, startRename?: () => void): MenuGroups => {
    const file = files.find((entry) => entry._id === id)
    if (!file) return []
    const scoped = scopeMenu(file, file.name)
    // Whoever may archive a file may change it.
    const editable = scoped.archive !== null
    const folders = files.filter((entry) => entry.type === 'folder' && !entry.archivedAt
      && (entry._id === file.parentId || canMoveFileInTree(files, id, entry._id)))
    const moveTo = (parentId: string | null) => {
      if (parentId === (file.parentId ?? null)) return
      void move(id, parentId).catch(failed('Could not move this.'))
    }
    return [
      [
        editable && { id: 'rename', label: 'Rename', icon: Pencil, onSelect: startRename ?? (() => renameItem(file.name, (name) => saveName(id, name), 200)) },
        file.type !== 'folder' && Boolean(file.downloadUrl || file.isStorageBacked) && { id: 'download', label: 'Download', icon: Download, immediate: true, onSelect: () => download(file) },
        editable && folders.length > 0 && {
          id: 'folder', label: 'Move to folder', icon: FolderInput, items: [
            { id: 'none', label: 'No folder', checked: !file.parentId, onSelect: () => moveTo(null) },
            ...folders.map((folder) => ({ id: folder._id, label: folder.name, icon: Folder, checked: folder._id === file.parentId, onSelect: () => moveTo(folder._id) })),
          ],
        },
        scoped.move,
      ],
      [
        { id: 'link', label: 'Copy link', icon: Link2, immediate: true, onSelect: () => void copyLink(hrefFor(file)) },
        file.type !== 'folder' && activeWorkspaceId !== null && file.userId === user?.id && {
          id: 'share', label: 'Share…', icon: Share2, onSelect: () => shareItem(activeWorkspaceId, { id, type: 'file', title: file.name }),
        },
      ],
      [scoped.archive],
    ]
  }, [activeWorkspaceId, files, hrefFor, move, saveName, scopeMenu, user?.id])

  return { menuFor, saveName }
}
