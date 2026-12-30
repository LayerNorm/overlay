import React, { useState } from 'react'
import { Alert } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { useTheme } from '../../hooks/useTheme'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useAppSession } from '../../contexts/AppSessionContext'
import type { KnowledgeFile } from '@overlay/app-core'
import { deleteKnowledgeFile, shareKnowledgeFile } from '../../services/knowledgeService'
import { moveFile, renameFile } from '../../services/filesService'
import { getRequestWorkspaceId } from '../../services/appApi'
import { ShareSheet } from '../workspace/ShareSheet'
import { RoomConfirmDialog, type RoomConfirmation } from '../chat/RoomSheets'
import { moveToWorkspace } from '../../services/scopeService'
import { moveToWorkspaceConfirmation } from '../../lib/moveToWorkspace'
import { deleteWithUndo } from '../files/pendingDelete'
import type { MenuGroups } from '../motion/HoldMenu'
import { showToast } from '../motion/Toast'
import { ChoiceSheet } from '../ui/ChoiceSheet'
import { Group, GroupRow } from '../ui/Grouped'

const isFolder = (file: KnowledgeFile) => file.type === 'folder' || file.kind === 'folder'

/** Folders a file can move into: not itself, not anything inside it, not where it already is. */
export function moveTargets(file: KnowledgeFile, files: readonly KnowledgeFile[]) {
  const byId = new Map(files.map((item) => [item._id, item]))
  const inside = (folderId: string) => {
    for (let id: string | null | undefined = folderId; id; id = byId.get(id)?.parentId)
      if (id === file._id) return true
    return false
  }
  return files
    .filter((item) => isFolder(item) && item._id !== file.parentId && !inside(item._id))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Rename, move, share and delete for files and folders. Moving and deleting a file happen at once and can be undone; a
 * folder takes everything in it along, so deleting one asks first. Render `overlays` once on the screen.
 */
export function useFileActions({ files = [], onDeleted }: { files?: readonly KnowledgeFile[]; onDeleted?: (file: KnowledgeFile) => void } = {}) {
  const router = useRouter()
  const { activeWorkspaceId, workspacesEnabled } = useWorkspace()
  const { isFeatureEnabled } = useAppSession()
  const { theme } = useTheme()
  const [confirmation, setConfirmation] = useState<RoomConfirmation | null>(null)
  const [moving, setMoving] = useState<KnowledgeFile | null>(null)
  const [sharing, setSharing] = useState<KnowledgeFile | null>(null)
  const canShare = workspacesEnabled && isFeatureEnabled('resourceSharing')

  const run = (title: string, operation: () => Promise<unknown>, after?: () => void) => {
    const scope = activeWorkspaceId
    if (!scope || getRequestWorkspaceId() !== scope) return
    void operation()
      .then(() => { if (getRequestWorkspaceId() === scope) after?.() })
      .catch((cause) => {
        if (getRequestWorkspaceId() === scope)
          Alert.alert(title, cause instanceof Error ? cause.message : 'Try again in a moment.')
      })
  }
  const rename = (file: KnowledgeFile) =>
    Alert.prompt(
      isFolder(file) ? 'Rename folder' : 'Rename file',
      undefined,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save',
          onPress: (value?: string) => {
            const name = value?.trim()
            if (name && name !== file.name) run('Could not rename', () => renameFile(file._id, name))
          },
        },
      ],
      'plain-text',
      file.name,
    )
  const move = (file: KnowledgeFile, folder: Pick<KnowledgeFile, '_id' | 'name'> | null) => {
    const before = file.parentId ?? null
    run('Could not move', () => moveFile(file._id, folder?._id ?? null), () => showToast({
      text: `Moved to ${folder?.name ?? 'Files'}`,
      icon: 'folder',
      undo: () => run('Could not move it back', () => moveFile(file._id, before)),
    }))
  }
  // Personal → Workspace only, after a confirmation; nothing moves back.
  const toWorkspace = (file: KnowledgeFile) =>
    setConfirmation(
      moveToWorkspaceConfirmation(file.name, () => run('Could not move to workspace', () => moveToWorkspace('files', file._id))),
    )
  const remove = (file: KnowledgeFile) => {
    if (!isFolder(file)) {
      if (!activeWorkspaceId || getRequestWorkspaceId() !== activeWorkspaceId) return
      deleteWithUndo(file, activeWorkspaceId)
      onDeleted?.(file)
      return
    }
    setConfirmation({
      title: `Delete “${file.name}”?`,
      message: 'The folder and everything in it will be removed from your workspace.',
      label: 'Delete folder',
      destructive: true,
      run: () => run('Could not delete', () => deleteKnowledgeFile(file._id), () => onDeleted?.(file)),
    })
  }
  const canMove = (file: KnowledgeFile, all: readonly KnowledgeFile[]) => Boolean(file.parentId) || moveTargets(file, all).length > 0
  const share = canShare ? (file: KnowledgeFile) => setSharing(file) : null
  const open = (file: KnowledgeFile) =>
    router.push(file.kind === 'note' ? { pathname: '/note/[id]', params: { id: file._id } } : { pathname: '/file/[id]', params: { id: file._id } })
  /** What holding a file or folder offers. */
  const menu = (file: KnowledgeFile, all: readonly KnowledgeFile[]): MenuGroups => [
    [
      ...(share ? [{ label: 'Share', icon: 'square.and.arrow.up', onPress: () => share(file) }] : []),
      { label: 'Rename', icon: 'pencil', onPress: () => rename(file) },
      ...(canMove(file, all) ? [{ label: 'Move to a folder', icon: 'folder', onPress: () => setMoving(file) }] : []),
      ...(file.scope !== 'workspace' ? [{ label: 'Move to workspace', icon: 'building.2', onPress: () => toWorkspace(file) }] : []),
    ],
    [{ label: 'Delete', icon: 'trash', destructive: true, onPress: () => remove(file) }],
  ]
  const choose = (folder: KnowledgeFile | null) => {
    if (moving) move(moving, folder)
    setMoving(null)
  }

  const overlays = (
    <>
      <RoomConfirmDialog request={confirmation} onClose={() => setConfirmation(null)} />
      <ChoiceSheet visible={Boolean(moving)} title={`Move “${moving?.name ?? ''}”`} onClose={() => setMoving(null)}>
        <Group>
          {moving?.parentId ? <GroupRow symbol="tray.full" title="Files" chevron={false} onPress={() => choose(null)} /> : null}
          {moving ? moveTargets(moving, files).map((folder) => (
            <GroupRow key={folder._id} symbol="folder" title={folder.name} chevron={false} onPress={() => choose(folder)} />
          )) : null}
        </Group>
      </ChoiceSheet>
      <ShareSheet
        visible={Boolean(sharing)}
        theme={theme}
        resource={activeWorkspaceId && sharing ? { workspaceId: activeWorkspaceId, resourceType: 'file', resourceId: sharing._id } : null}
        resourceTitle={sharing?.name ?? 'File'}
        onSetPublicVisibility={async (visibility) => (await shareKnowledgeFile(sharing!._id, visibility)).url}
        onClose={() => setSharing(null)}
      />
    </>
  )
  return { open, menu, canMove, chooseFolder: setMoving, rename, move, toWorkspace, remove, share, overlays }
}

export type FileActions = ReturnType<typeof useFileActions>

/** "…" navigation-bar menu for an open file or note. */
export function FileToolbarMenu({
  file,
  files,
  actions,
  onDownload,
  onShareCopy,
}: {
  file: KnowledgeFile
  files: readonly KnowledgeFile[]
  actions: FileActions
  onDownload?: () => void
  /** The same as a button of its own, on a photo. */
  onShareCopy?: () => void
}) {
  const targets = moveTargets(file, files)
  return (
    <Stack.Toolbar placement="right">
      {onShareCopy ? <Stack.Toolbar.Button icon="square.and.arrow.up" accessibilityLabel="Share this photo" onPress={onShareCopy} /> : null}
      <Stack.Toolbar.Menu icon="ellipsis" accessibilityLabel="File options">
        {[
          onDownload ? (
            <Stack.Toolbar.MenuAction key="download" icon="square.and.arrow.down" onPress={onDownload}>
              Save or send a copy
            </Stack.Toolbar.MenuAction>
          ) : null,
          <Stack.Toolbar.MenuAction key="rename" icon="pencil" onPress={() => actions.rename(file)}>
            Rename
          </Stack.Toolbar.MenuAction>,
          <Stack.Toolbar.Menu key="move" icon="folder" title="Move to">
            {[
              file.parentId ? (
                <Stack.Toolbar.MenuAction key="root" icon="tray.full" onPress={() => actions.move(file, null)}>
                  Files
                </Stack.Toolbar.MenuAction>
              ) : null,
              ...targets.map((folder) => (
                <Stack.Toolbar.MenuAction key={folder._id} icon="folder" onPress={() => actions.move(file, folder)}>
                  {folder.name}
                </Stack.Toolbar.MenuAction>
              )),
            ]}
          </Stack.Toolbar.Menu>,
          file.scope !== 'workspace' ? (
            <Stack.Toolbar.MenuAction key="workspace" icon="building.2" onPress={() => actions.toWorkspace(file)}>
              Move to workspace
            </Stack.Toolbar.MenuAction>
          ) : null,
          actions.share ? (
            <Stack.Toolbar.MenuAction key="share" icon="person.crop.circle.badge.plus" onPress={() => actions.share!(file)}>
              Share
            </Stack.Toolbar.MenuAction>
          ) : null,
          <Stack.Toolbar.Menu key="danger" inline title="">
            <Stack.Toolbar.MenuAction icon="trash" destructive onPress={() => actions.remove(file)}>
              Delete
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>,
        ]}
      </Stack.Toolbar.Menu>
    </Stack.Toolbar>
  )
}
