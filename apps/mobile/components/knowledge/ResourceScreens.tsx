import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Alert } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as DocumentPicker from 'expo-document-picker'
import { shareCachedFile, writeCacheFile } from '../../lib/cachedFile'
import { errorText } from '../../lib/errorText'
import { fileTypeLabel, fileView } from '../../lib/fileKinds'
import { saveFileText } from '../../lib/fileText'
import { useTheme } from '../../hooks/useTheme'
import type { KnowledgeFile } from '@overlay/app-core'
import { useWorkspace } from '../../contexts/WorkspaceContext'
import { useDrawer } from '../../contexts/DrawerContext'
import { useNativeDataReady } from '../../contexts/ConvexAuthProvider'
import { useAppSession } from '../../contexts/AppSessionContext'
import { useLiveResource } from '../../hooks/useLiveResource'
import { api, type Id } from '../../services/convexClient'
import {
  createKnowledgeFolder,
  createFileWithStorage,
  getKnowledgeFileContent,
  getUploadUrl,
  uploadToR2,
} from '../../services/knowledgeService'
import { createNote, loadNote, saveNote } from '../../services/noteStorage'
import { moveFile } from '../../services/filesService'
import { AUTH_BASE_URL } from '../../services/appConfig'
import { appRequest, getRequestWorkspaceId } from '../../services/appApi'
import { TabToolbar } from '../navigation/nativeHeader'
import { useMode } from '../../contexts/ModeContext'
import { FeatureGate } from '../ui/FeatureGate'
import { ResourcePage, ResourceState } from './ResourceViews'
import { FileToolbarMenu, useFileActions } from './FileActions'
import { FilesList, isFolder } from '../files/FilesList'
import { NativeFileView, WebPageView } from '../files/FileViewers'
import { useDeletedFiles } from '../files/pendingDelete'
import { PhotoPager, type Photo } from '../files/PhotoPager'
import { SheetView } from '../files/SheetView'
import { TextFile } from '../files/TextFile'
import { showToast } from '../motion/Toast'
import NotePage from '../notes/NotePage'

export function useResourceScope() {
  const { activeWorkspaceId } = useWorkspace()
  const ready = useNativeDataReady()
  const { theme, isDark } = useTheme()
  const { openDrawer } = useDrawer()
  const { top } = useSafeAreaInsets()
  const router = useRouter()
  return { workspaceId: ready ? activeWorkspaceId : null, theme, isDark, openDrawer, top, router }
}

export function FilesBrowserScreen({ initialParentId }: { initialParentId?: string } = {}) {
  const { workspaceId, theme, router } = useResourceScope()
  const { capabilities } = useAppSession()
  const [query, setQuery] = useState('')
  // Files follow the app's Workspace | Personal mode, as on the web.
  const { mode } = useMode()
  const files = useLiveResource(
    api.files.browse.list,
    workspaceId && capabilities.files ? { workspaceId, view: mode } : null,
  )
  const [folder] = useState<{ workspaceId: string; id: string | null } | null>(
    initialParentId && workspaceId ? { workspaceId, id: initialParentId } : null,
  )
  const [busy, setBusy] = useState(false)
  /** Name of the file on its way up, shown as the first row. */
  const [uploading, setUploading] = useState<string>()
  const actions = useFileActions({ files: files.data ?? undefined })
  const deleted = useDeletedFiles()
  const parentId = folder?.workspaceId === workspaceId ? folder.id : null
  const children = useLiveResource(
    api.files.browse.children,
    workspaceId && parentId ? { workspaceId, parentId, view: mode } : null,
  )
  const all = files.data
  const inFolder = children.data?.files
  const displayed = useMemo(() => {
    const rows = parentId && all ? [...all.filter((file) => file.parentId !== parentId), ...(inFolder ?? [])] : all
    return rows?.filter((file) => !deleted.has(file._id))
  }, [parentId, all, inFolder, deleted])
  const newFolder = () =>
    Alert.prompt('New folder', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Create', onPress: (value?: string) => { if (value?.trim()) void add('folder', value.trim()) } },
    ], 'plain-text')
  async function add(kind: 'folder' | 'upload', name = '') {
    if (!workspaceId || getRequestWorkspaceId() !== workspaceId || busy) return
    const scope = workspaceId
    setBusy(true)
    try {
      let id: string | undefined
      if (kind === 'folder') {
        id = (await createKnowledgeFolder({ name, parentId })).id
      } else {
        const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true })
        if (picked.canceled || getRequestWorkspaceId() !== scope) return
        const file = picked.assets[0]
        setUploading(file.name)
        const mimeType = file.mimeType || 'application/octet-stream'
        const bytes = await (await fetch(file.uri)).arrayBuffer()
        const upload = await getUploadUrl({
          name: file.name,
          mimeType,
          sizeBytes: bytes.byteLength,
        })
        if (getRequestWorkspaceId() !== scope) return
        await uploadToR2(upload.presignedUrl, bytes, mimeType)
        if (getRequestWorkspaceId() !== scope) return
        id = (
          await createFileWithStorage({
            name: file.name,
            r2Key: upload.r2Key,
            sizeBytes: bytes.byteLength,
            parentId,
          })
        ).id
      }
      if (getRequestWorkspaceId() !== scope) return
      if (kind === 'upload' && id) router.push({ pathname: '/file/[id]', params: { id } })
    } catch (cause) {
      if (getRequestWorkspaceId() === scope)
        Alert.alert(kind === 'folder' ? 'Could not create the folder' : 'Could not upload the file', errorText(cause, 'Try again in a moment.'))
    } finally {
      setBusy(false)
      setUploading(undefined)
    }
  }
  if (!capabilities.files) return <FeatureGate title="Files are turned off" />
  return (
    <>
      <Stack.Screen
        options={{
          ...(parentId ? { title: files.data?.find((file) => file._id === parentId)?.name ?? 'Folder' } : {}),
          headerSearchBarOptions: {
            placeholder: 'Search files',
            hideWhenScrolling: true,
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(''),
          },
        }}
      />
      {(() => {
        const addMenu = (
          <Stack.Toolbar.Menu icon="plus" accessibilityLabel="Add">
            <Stack.Toolbar.MenuAction icon="doc.text" onPress={() => router.push({ pathname: '/note/[id]', params: { id: 'new', ...(parentId ? { folder: parentId } : {}) } })}>
              New note
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="folder.badge.plus" onPress={newFolder}>
              New folder
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.MenuAction icon="square.and.arrow.up" onPress={() => void add('upload')}>
              Upload file
            </Stack.Toolbar.MenuAction>
          </Stack.Toolbar.Menu>
        )
        return parentId ? (
          <Stack.Toolbar placement="right">{addMenu}</Stack.Toolbar>
        ) : (
          <TabToolbar>{addMenu}</TabToolbar>
        )
      })()}
      {displayed && !(parentId && (children.loading || children.error || children.data === null)) ? (
        <FilesList
          files={displayed}
          folderId={parentId}
          query={query}
          uploading={uploading}
          actions={actions}
          onFolder={(id) => router.push({ pathname: '/(tabs)/files/file/[id]', params: { id } })}
          footer={children.data?.complete === false ? (
            <ResourceState theme={theme} empty="Some files are not shown. Open this folder on web to browse the full list." />
          ) : undefined}
        />
      ) : (
        <ResourcePage theme={theme}>
          <ResourceState
            theme={theme}
            loading={files.loading || !workspaceId || Boolean(parentId && children.loading)}
            error={
              files.error ||
              children.error ||
              (parentId && children.data === null ? 'This folder is no longer available.' : undefined) ||
              (files.data === null ? 'Files are unavailable in this workspace.' : undefined)
            }
            onRetry={() => {
              files.retry()
              children.retry()
            }}
          />
        </ResourcePage>
      )}
      {actions.overlays}
    </>
  )
}

/** `list` is `all` for a file opened from the whole of Files rather than from its folder. */
export function ResourceDocumentScreen({ id, list }: { id: string; list?: string }) {
  const { activeWorkspaceId } = useWorkspace()
  return <ResourceDocumentBody key={`${activeWorkspaceId}:${id}`} id={id} list={list} />
}

const NEW_NOTE: KnowledgeFile = { _id: 'new', name: 'Untitled', type: 'note', kind: 'note', parentId: null, content: '', createdAt: 0, updatedAt: 0 }

/** A new note opens at once. It is made when there is something to save, so one left empty leaves nothing behind. */
export function NewNoteScreen({ folder }: { folder?: string }) {
  const { workspaceId, router } = useResourceScope()
  const [scope] = useState(() => getRequestWorkspaceId())
  const [id, setId] = useState<string>()
  const made = useRef<string | undefined>(undefined)
  const file = useLiveResource(api.files.browse.get, workspaceId && workspaceId === scope && id ? { workspaceId, fileId: id as Id<'files'> } : null)
  const tree = useLiveResource(api.files.browse.list, workspaceId && workspaceId === scope && id ? { workspaceId } : null)
  const actions = useFileActions({ onDeleted: () => router.back() })
  return (
    <>
      <NotePage
        // The text of a very long note comes cut short here, so the page keeps its own.
        file={file.data && !file.data.textInObjectStore ? file.data : NEW_NOTE}
        onSave={async ({ title, content, expectedUpdatedAt }) => {
          if (getRequestWorkspaceId() !== scope) throw new Error('Workspace changed. Go back to it to save this note.')
          if (made.current) return saveNote({ id: made.current, folderId: null, title, content, updatedAt: expectedUpdatedAt, createdAt: 0 })
          const note = await createNote({ title, content })
          made.current = note.id
          setId(note.id)
          if (!folder) return note
          try {
            await moveFile(note.id, folder)
            // Moving it makes a new version, which the next save has to name.
            return (await loadNote(note.id)) ?? note
          } catch (cause) {
            showToast({ text: errorText(cause, 'This note is in Files, not in its folder.') })
            return note
          }
        }}
      />
      {file.data ? <FileToolbarMenu file={file.data} files={tree.data ?? []} actions={actions} /> : null}
      {actions.overlays}
    </>
  )
}

function ResourceDocumentBody({ id, list }: { id: string; list?: string }) {
  const { workspaceId, theme, router } = useResourceScope()
  const file = useLiveResource(
    api.files.browse.get,
    workspaceId && id ? { workspaceId, fileId: id as Id<'files'> } : null,
  )
  const [body, setBody] = useState<{ key: string; content?: string; error?: string }>({ key: '' })
  const [bodyAttempt, setBodyAttempt] = useState(0)
  const bodyKey = JSON.stringify([workspaceId, id, file.data?.updatedAt, bodyAttempt])
  const needsBody = Boolean(file.data?.textInObjectStore)
  useEffect(() => {
    if (!needsBody || !workspaceId) return
    let active = true
    void getKnowledgeFileContent(id)
      .then((content) => {
        if (active && getRequestWorkspaceId() === workspaceId) setBody({ key: bodyKey, content })
      })
      .catch((cause) => {
        if (active)
          setBody({
            key: bodyKey,
            error: errorText(cause, 'Could not load this file.'),
          })
      })
    return () => {
      active = false
    }
  }, [needsBody, workspaceId, id, bodyKey])
  const tree = useLiveResource(api.files.browse.list, workspaceId ? { workspaceId } : null)
  const actions = useFileActions({ onDeleted: () => router.back() })
  const deleted = useDeletedFiles()
  const loadedBody = body.key === bodyKey ? body : undefined
  const row = file.data
  const content = loadedBody?.content
  const fresh = useMemo(
    () => (row && (!needsBody || content !== undefined) ? { ...row, ...(needsBody ? { textContent: content } : {}) } : undefined),
    [row, needsBody, content],
  )
  // Saving changes a file's version, and its new text then takes a moment to load. The page stays as it is until then.
  const [shown, setShown] = useState(fresh)
  if (fresh && fresh !== shown) setShown(fresh)
  const doc = row === null ? null : fresh ?? shown
  const view = doc ? fileView(doc) : 'text'

  // The photos beside this one, as they were when it was opened, so nothing moves while swiping.
  const [photos, setPhotos] = useState<Photo[]>()
  const [photoId, setPhotoId] = useState(id)
  if (doc && view === 'photo' && !photos && (tree.data !== undefined || tree.error)) {
    const beside = (tree.data ?? [])
      .filter((item) => item.downloadUrl && fileTypeLabel(item) === 'Photo' && !deleted.has(item._id) && item.scope === doc.scope && (list === 'all' || item.parentId === doc.parentId))
      .sort((a, b) => b.updatedAt - a.updatedAt)
    setPhotos((beside.some((item) => item._id === id) ? beside : [doc]).map((item) => ({ id: item._id, url: item.downloadUrl!, name: item.name })))
  }
  /** A copy on this phone, under the file's own name. */
  async function saveCopy(doc: KnowledgeFile | null | undefined): Promise<string> {
    if (!doc || !workspaceId || getRequestWorkspaceId() !== workspaceId) throw new Error('This file is no longer open.')
    let bytes: string | Uint8Array = doc.textContent ?? doc.content ?? ''
    if (doc.downloadUrl) {
      const url = new URL(doc.downloadUrl, AUTH_BASE_URL)
      if (
        url.origin !== new URL(AUTH_BASE_URL).origin ||
        !url.pathname.startsWith('/api/v1/files/')
      )
        throw new Error('Could not download this file.')
      const response = await appRequest(url.pathname + url.search, { workspaceId })
      if (!response.ok) throw new Error('Could not download this file.')
      bytes = new Uint8Array(await response.arrayBuffer())
    }
    if (!bytes.length) throw new Error('This file is empty.')
    if (getRequestWorkspaceId() !== workspaceId) throw new Error('Workspace changed. Reopen this file.')
    return writeCacheFile(doc._id, doc.name, bytes)
  }
  async function download(doc: KnowledgeFile) {
    try {
      await shareCachedFile(await saveCopy(doc))
    } catch (cause) {
      if (getRequestWorkspaceId() === workspaceId)
        Alert.alert('Could not get this file', errorText(cause, 'Try again in a moment.'))
    }
  }
  if (doc && isFolder(doc)) return <FilesBrowserScreen initialParentId={id} />
  if (doc && doc.kind !== 'note' && view !== 'text') {
    const load = () => saveCopy(doc)
    const current = photoId === id ? doc : tree.data?.find((item) => item._id === photoId) ?? doc
    // An uploaded sheet can't be replaced by its edited text, so only sheets that are text in Overlay can be changed.
    const editable = view === 'sheet' && (!doc.downloadUrl || doc.textInObjectStore) && (doc.textContent ?? doc.content) !== undefined
    return (
      <>
        {view === 'photo' ? <PhotoPager key={photos ? 'all' : 'one'} photos={photos ?? [{ id, url: doc.downloadUrl!, name: doc.name }]} start={id} onPhoto={setPhotoId} />
          : view === 'sheet' ? (
            <SheetView
              key={editable ? id : `${id}:${doc.updatedAt}`} name={doc.name} text={doc.textContent ?? doc.content} load={load} theme={theme}
              edit={editable ? { updatedAt: doc.updatedAt, onSave: ({ content, expectedUpdatedAt }) => {
                if (getRequestWorkspaceId() !== workspaceId) return Promise.reject(new Error('Workspace changed. Reopen this file.'))
                return saveFileText(id, content, expectedUpdatedAt)
              } } : undefined}
            />
          ) : (
            <>
              <Stack.Screen options={{ title: doc.name }} />
              {view === 'page' ? <WebPageView html={doc.textContent ?? doc.content ?? ''} theme={theme} />
                : <NativeFileView key={`${id}:${doc.updatedAt}`} load={load} theme={theme} />}
            </>
          )}
        <FileToolbarMenu
          file={current} files={tree.data ?? []} actions={actions}
          onDownload={view === 'photo' ? undefined : () => void download(doc)}
          onShareCopy={view === 'photo' ? () => void download(current) : undefined}
        />
        {actions.overlays}
      </>
    )
  }
  const menu = doc ? (
    <FileToolbarMenu file={doc} files={tree.data ?? []} actions={actions} onDownload={doc.kind === 'note' ? undefined : () => void download(doc)} />
  ) : null
  if (doc?.kind === 'note') {
    return (
      <>
        <NotePage
          file={doc}
          onSave={async ({ title, content, expectedUpdatedAt }) => {
            if (getRequestWorkspaceId() !== workspaceId) throw new Error('Workspace changed. Reopen this note.')
            return saveNote({ id, folderId: doc.parentId, title, content, updatedAt: expectedUpdatedAt, createdAt: doc.createdAt })
          }}
        />
        {menu}
        {actions.overlays}
      </>
    )
  }
  return (
    <ResourcePage theme={theme} title={doc?.name ?? ''}>
      {doc ? (
        <TextFile theme={theme} file={doc} />
      ) : (
        <ResourceState
          theme={theme}
          loading={!loadedBody?.error && (file.loading || !workspaceId || needsBody)}
          error={
            file.error ||
            loadedBody?.error ||
            (doc === null ? 'This file is no longer available.' : undefined)
          }
          onRetry={() => {
            file.retry()
            setBodyAttempt((value) => value + 1)
          }}
        />
      )}
      {menu}
      {actions.overlays}
    </ResourcePage>
  )
}
