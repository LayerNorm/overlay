'use client'
import { unstyledButton, unstyledInput } from '@overlay/ui/control-reset'
import React, { createContext, useContext, type ReactNode } from 'react'
import {
  ArrowLeft,
  FolderInput,
  FolderOpen,
  LayoutGrid,
  LayoutList,
  Plus,
  SquareMousePointer,
  Trash2,
} from 'lucide-react'
import type {
  KnowledgeFileNode as FileNode,
  KnowledgeOutputFilter as OutputFilter,
  KnowledgeTab as Tab,
} from '@overlay/app-core'
import { AppScreenHeader } from '@overlay/modules-react/shell'
import { HeaderSearch, Button, Input } from '@overlay/ui/primitives'
import { KnowledgeRowActionsContext } from './file-views'
import { FilesCreateUploadControls, OutputFilterMenu } from './toolbar-menus'


type KnowledgeLayout = 'list' | 'cards'
type FilesCategory = 'all' | 'notes' | 'files' | 'outputs'

function FolderBackButton({ activeFolder, moveFileToParent, navigateToFolder }: {
  activeFolder: FileNode
  moveFileToParent: (fileId: string, parentId: string | null) => void
  navigateToFolder: (folderId: string | null) => void
}) {
  const label = activeFolder.parentId ? 'Back to parent folder' : 'Back to all files'
  return (
    <Button variant="ghost"
      size="icon"
      type="button"
      onClick={() => navigateToFolder(activeFolder.parentId)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('application/x-overlay-file-id')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
      }}
      onDrop={(e) => {
        e.preventDefault()
        const fileId = e.dataTransfer.getData('application/x-overlay-file-id')
        if (!fileId || fileId === activeFolder._id) return
        moveFileToParent(fileId, activeFolder.parentId)
      }}
      title={label}
      aria-label={label}
    >
      <ArrowLeft size={16} />
    </Button>
  )
}

const FILES_TITLES: Record<FilesCategory, string> = { all: 'All', notes: 'Notes', outputs: 'Outputs', files: 'Files' }

function tabTitle(mode: 'knowledge' | 'files', activeTab: Tab, filesCategory: FilesCategory) {
  if (mode === 'files') return FILES_TITLES[filesCategory] ?? 'Files'
  return activeTab === 'memories' ? 'Memories' : activeTab === 'files' ? 'Files' : 'Outputs'
}

function BulkSelectControls({
  activeTab,
  bulkDeleting,
  onBulkDeleteFiles,
  onBulkDeleteMemories,
  onBulkDeleteOutputs,
  onExitSelectMode,
  selectedFileCount,
  selectedMemoryCount,
  selectedOutputCount,
}: {
  activeTab: Tab
  bulkDeleting: boolean
  onBulkDeleteFiles: () => void
  onBulkDeleteMemories: () => void
  onBulkDeleteOutputs: () => void
  onExitSelectMode: () => void
  selectedFileCount: number
  selectedMemoryCount: number
  selectedOutputCount: number
}) {
  const renderBulkActions = useContext(KnowledgeBulkActionsContext)
  const bulkSelection = useContext(KnowledgeBulkSelectionContext)
  if (activeTab !== 'memories' && activeTab !== 'files' && activeTab !== 'outputs') return null
  const selectedCount =
    activeTab === 'memories'
      ? selectedMemoryCount
      : activeTab === 'files'
        ? selectedFileCount
        : selectedOutputCount


  return (
    <>
      <Button variant="ghost" size="sm" type="button" onClick={onExitSelectMode}>
        Cancel
      </Button>
      {activeTab === 'files' && bulkSelection && selectedCount > 0 ? renderBulkActions?.(bulkSelection) : null}
      <Button variant="danger"
        size="sm"
        type="button"
        disabled={bulkDeleting || selectedCount === 0}
        onClick={() => {
          if (activeTab === 'memories') onBulkDeleteMemories()
          else if (activeTab === 'files') onBulkDeleteFiles()
          else onBulkDeleteOutputs()
        }}
      >
        <Trash2 size={13} />
        {bulkDeleting ? 'Deleting…' : `Delete (${selectedCount})`}
      </Button>
    </>
  )
}

const LAYOUTS = [
  { value: 'list', label: 'List', icon: LayoutList },
  { value: 'cards', label: 'Tiles', icon: LayoutGrid },
] as const

/** The two layouts as plain buttons sharing one bubble; the one in use is shaded. */
function LayoutControls({
  layout,
  onUpdateQuery,
}: {
  layout: KnowledgeLayout
  onUpdateQuery: (updates: Record<string, string | null | undefined>) => void
}) {
  return (
    <>
      {LAYOUTS.map(({ value, label, icon: Icon }) => (
        <Button key={value} variant="ghost" size="icon" type="button" title={label} aria-label={label} aria-pressed={layout === value}
          onClick={() => onUpdateQuery({ layout: value })}>
          <Icon size={16} aria-hidden />
        </Button>
      ))}
    </>
  )
}

function HeaderSearchForTab({
  activeTab,
  fileSearchOpen,
  fileSearchQuery,
  memorySearchOpen,
  memorySearchQuery,
  onSetFileSearchOpen,
  onSetFileSearchQuery,
  onSetMemorySearchOpen,
  onSetMemorySearchQuery,
}: {
  activeTab: Tab
  fileSearchOpen: boolean
  fileSearchQuery: string
  memorySearchOpen: boolean
  memorySearchQuery: string
  onSetFileSearchOpen: (value: boolean | ((value: boolean) => boolean)) => void
  onSetFileSearchQuery: (value: string) => void
  onSetMemorySearchOpen: (value: boolean | ((value: boolean) => boolean)) => void
  onSetMemorySearchQuery: (value: string) => void
}) {
  if (activeTab === 'files') {
    return (
      <HeaderSearch
        value={fileSearchQuery}
        onChange={onSetFileSearchQuery}
        open={fileSearchOpen}
        onOpenChange={onSetFileSearchOpen}
        label="Search files"
        placeholder="Search files…"
      />
    )
  }
  if (activeTab === 'memories') {
    return (
      <HeaderSearch
        value={memorySearchQuery}
        onChange={onSetMemorySearchQuery}
        open={memorySearchOpen}
        onOpenChange={onSetMemorySearchOpen}
        label="Search memories"
        placeholder="Search memories…"
      />
    )
  }
  return null
}

/**
 * Whether the person may add files here. A host that shows a place where nothing can be added (an archive, or a
 * workspace whose admin restricted creating) provides `false` and the create and upload controls are left out.
 */
export const KnowledgeCreateAccessContext = createContext(true)

/** The files selected in select mode, and what to call once they have left this list. */
export interface KnowledgeBulkSelection {
  nodes: readonly FileNode[]
  afterChange: () => void
}

export const KnowledgeBulkSelectionContext = createContext<KnowledgeBulkSelection | null>(null)

/**
 * Extra bulk controls shown beside Delete in select mode (the web app adds Move and Archive, which depend on who is
 * viewing). Absent means none.
 */
export const KnowledgeBulkActionsContext = createContext<((selection: KnowledgeBulkSelection) => ReactNode) | null>(null)

function TabActionControls({
  activeTab,
  activeFolder,
  createMenuOpen,
  createMenuRef,
  fileUploadRef,
  folderUploadRef,
  mode,
  onCreateNoteFile,
  onImportMemory,
  onNewMemory,
  onPickFile,
  onPickFolder,
  setCreateMenuOpen,
  setDialog,
  setDialogName,
  setUploadMenuOpen,
  uploadMenuOpen,
  uploadMenuRef,
}: {
  activeTab: Tab
  activeFolder: FileNode | null
  createMenuOpen: boolean
  createMenuRef: React.RefObject<HTMLDivElement | null>
  fileUploadRef: React.RefObject<HTMLInputElement | null>
  folderUploadRef: React.RefObject<HTMLInputElement | null>
  mode: 'knowledge' | 'files'
  onCreateNoteFile: () => void
  onImportMemory: () => void
  onNewMemory: () => void
  onPickFile?: () => void
  onPickFolder?: () => void
  setCreateMenuOpen: (value: boolean | ((value: boolean) => boolean)) => void
  setDialog: (value: { type: 'file' | 'folder'; parentId: string | null } | null) => void
  setDialogName: (value: string) => void
  setUploadMenuOpen: (value: boolean | ((value: boolean) => boolean)) => void
  uploadMenuOpen: boolean
  uploadMenuRef: React.RefObject<HTMLDivElement | null>
}) {
  const canCreate = useContext(KnowledgeCreateAccessContext)
  if (activeTab === 'memories') {
    return (
      <>
        <Button variant="ghost" size="sm" type="button" onClick={onImportMemory}>
          <FolderInput size={13} />
          Import
        </Button>
        <Button variant="ghost" size="sm" type="button" onClick={onNewMemory}>
          <Plus size={13} />
          New Memory
        </Button>
      </>
    )
  }
  if (activeTab === 'files') {
    if (!canCreate) return null
    return (
      <FilesCreateUploadControls
        activeFolder={activeFolder}
        createMenuOpen={createMenuOpen}
        createMenuRef={createMenuRef}
        fileUploadRef={fileUploadRef}
        folderUploadRef={folderUploadRef}
        mode={mode}
        onCreateNoteFile={onCreateNoteFile}
        onPickFile={onPickFile}
        onPickFolder={onPickFolder}
        setCreateMenuOpen={setCreateMenuOpen}
        setDialog={setDialog}
        setDialogName={setDialogName}
        setUploadMenuOpen={setUploadMenuOpen}
        uploadMenuOpen={uploadMenuOpen}
        uploadMenuRef={uploadMenuRef}
      />
    )
  }
  return null
}

export function KnowledgeViewHeader({
  activeFolder,
  activeTab,
  bulkDeleting,
  createMenuOpen,
  createMenuRef,
  fileCount,
  fileSearchOpen,
  fileSearchQuery,
  filesCategory,
  fileTitle,
  fileUploadRef,
  folderBreadcrumb,
  folderUploadRef,
  isSavingFile,
  layout,
  memoryCount,
  memorySearchOpen,
  memorySearchQuery,
  mode,
  moveFileToParent,
  navigateToFolder,
  onBulkDeleteFiles,
  onBulkDeleteMemories,
  onBulkDeleteOutputs,
  onCloseFile,
  onCreateNoteFile,
  onPickFile,
  onPickFolder,
  onExitSelectMode,
  onFileTitleChange,
  onSetFileSearchOpen,
  onSetFileSearchQuery,
  onImportMemory,
  onNewMemory,
  onSetMemorySearchOpen,
  onSetMemorySearchQuery,
  onSetSelectMode,
  onUpdateQuery,
  outputFilter,
  outputFilterOpen,
  outputFilterRef,
  rootItemCount,
  selectedFile,
  selectedFileCount,
  selectedMemoryCount,
  selectedOutputCount,
  selectMode,
  setCreateMenuOpen,
  setDialog,
  setDialogName,
  setOutputFilterOpen,
  setUploadMenuOpen,
  uploadMenuOpen,
  uploadMenuRef,
  onCommitOutputFilter,
}: {
  activeFolder: FileNode | null
  activeTab: Tab
  bulkDeleting: boolean
  createMenuOpen: boolean
  createMenuRef: React.RefObject<HTMLDivElement | null>
  fileCount: number
  fileSearchOpen: boolean
  fileSearchQuery: string
  filesCategory: FilesCategory
  fileTitle: string
  fileUploadRef: React.RefObject<HTMLInputElement | null>
  folderBreadcrumb: FileNode[]
  folderUploadRef: React.RefObject<HTMLInputElement | null>
  isSavingFile: boolean
  layout: KnowledgeLayout
  memoryCount: number
  memorySearchOpen: boolean
  memorySearchQuery: string
  mode: 'knowledge' | 'files'
  moveFileToParent: (fileId: string, parentId: string | null) => void
  navigateToFolder: (folderId: string | null) => void
  onBulkDeleteFiles: () => void
  onBulkDeleteMemories: () => void
  onBulkDeleteOutputs: () => void
  onCloseFile: () => void
  onCreateNoteFile: () => void
  onPickFile?: () => void
  onPickFolder?: () => void
  onExitSelectMode: () => void
  onFileTitleChange: (value: string) => void
  onSetFileSearchOpen: (value: boolean | ((value: boolean) => boolean)) => void
  onSetFileSearchQuery: (value: string) => void
  onImportMemory: () => void
  onNewMemory: () => void
  onSetMemorySearchOpen: (value: boolean | ((value: boolean) => boolean)) => void
  onSetMemorySearchQuery: (value: string) => void
  onSetSelectMode: (value: boolean) => void
  onUpdateQuery: (updates: Record<string, string | null | undefined>) => void
  outputFilter: OutputFilter
  outputFilterOpen: boolean
  outputFilterRef: React.RefObject<HTMLDivElement | null>
  rootItemCount: number
  selectedFile: FileNode | null
  selectedFileCount: number
  selectedMemoryCount: number
  selectedOutputCount: number
  selectMode: boolean
  setCreateMenuOpen: (value: boolean | ((value: boolean) => boolean)) => void
  setDialog: (value: { type: 'file' | 'folder'; parentId: string | null } | null) => void
  setDialogName: (value: string) => void
  setOutputFilterOpen: (value: boolean | ((value: boolean) => boolean)) => void
  setUploadMenuOpen: (value: boolean | ((value: boolean) => boolean)) => void
  uploadMenuOpen: boolean
  uploadMenuRef: React.RefObject<HTMLDivElement | null>
  onCommitOutputFilter: (filter: OutputFilter) => void
}) {
  const renderRowActions = useContext(KnowledgeRowActionsContext)
  if (selectedFile) {
    return (
      <AppScreenHeader
        leading={<Button variant="ghost" size="icon" type="button" onClick={onCloseFile} title="Back to files" aria-label="Back to files"><ArrowLeft size={16} /></Button>}
        title={(
          <Input
            type="text"
            aria-label="File title"
            value={fileTitle}
            onChange={(e) => onFileTitleChange(e.target.value)}
            placeholder="File title..."
            className={unstyledInput('w-56 max-w-full min-w-0 bg-transparent text-sm font-medium text-(--foreground) outline-hidden placeholder:text-(--muted)')}
          />
        )}
        metadata={isSavingFile ? 'Saving...' : undefined}
        actions={renderRowActions?.(selectedFile, 'header')}
      />
    )
  }
  const folder = activeTab === 'files' ? activeFolder : null
  const count = folder ? rootItemCount : activeTab === 'memories' ? memoryCount : activeTab === 'files' ? fileCount : null
  return (
    <AppScreenHeader
      leading={folder ? <FolderBackButton activeFolder={folder} moveFileToParent={moveFileToParent} navigateToFolder={navigateToFolder} /> : undefined}
      icon={folder ? <FolderOpen size={16} className="shrink-0 text-(--muted-light)" /> : undefined}
      title={folder ? undefined : tabTitle(mode, activeTab, filesCategory)}
      breadcrumbs={folder ? folderBreadcrumb.map((node, i) => ({
        label: i === folderBreadcrumb.length - 1 ? node.name : (
          <Button variant="ghost" type="button" onClick={() => navigateToFolder(node._id)}
            className={unstyledButton('block max-w-full truncate text-(--muted) hover:text-(--foreground)')}>
            {node.name}
          </Button>
        ),
      })) : undefined}
      views={mode === 'files' && !folder}
      metadata={count !== null && !memorySearchOpen ? `${count} ${count === 1 ? 'item' : 'items'}` : undefined}
      search={selectMode ? undefined : (
        <HeaderSearchForTab
          activeTab={activeTab}
          fileSearchOpen={fileSearchOpen}
          fileSearchQuery={fileSearchQuery}
          memorySearchOpen={memorySearchOpen}
          memorySearchQuery={memorySearchQuery}
          onSetFileSearchOpen={onSetFileSearchOpen}
          onSetFileSearchQuery={onSetFileSearchQuery}
          onSetMemorySearchOpen={onSetMemorySearchOpen}
          onSetMemorySearchQuery={onSetMemorySearchQuery}
        />
      )}
      extras={selectMode ? undefined : (
        <LayoutControls layout={layout} onUpdateQuery={onUpdateQuery} />
      )}
      actions={selectMode ? (
        <BulkSelectControls
          activeTab={activeTab}
          bulkDeleting={bulkDeleting}
          onBulkDeleteFiles={onBulkDeleteFiles}
          onBulkDeleteMemories={onBulkDeleteMemories}
          onBulkDeleteOutputs={onBulkDeleteOutputs}
          onExitSelectMode={onExitSelectMode}
          selectedFileCount={selectedFileCount}
          selectedMemoryCount={selectedMemoryCount}
          selectedOutputCount={selectedOutputCount}
        />
      ) : (
        <>
          <Button variant="ghost" size="icon" type="button" title="Select items" aria-label="Select items" onClick={() => onSetSelectMode(true)}>
            <SquareMousePointer size={15} />
          </Button>
          {activeTab === 'outputs' ? (
            <OutputFilterMenu
              onCommit={onCommitOutputFilter}
              open={outputFilterOpen}
              outputFilter={outputFilter}
              outputFilterRef={outputFilterRef}
              setOpen={setOutputFilterOpen}
            />
          ) : null}
          <TabActionControls
            activeTab={activeTab}
            activeFolder={activeFolder}
            createMenuOpen={createMenuOpen}
            createMenuRef={createMenuRef}
            fileUploadRef={fileUploadRef}
            folderUploadRef={folderUploadRef}
            mode={mode}
            onCreateNoteFile={onCreateNoteFile}
            onImportMemory={onImportMemory}
            onNewMemory={onNewMemory}
            onPickFile={onPickFile}
            onPickFolder={onPickFolder}
            setCreateMenuOpen={setCreateMenuOpen}
            setDialog={setDialog}
            setDialogName={setDialogName}
            setUploadMenuOpen={setUploadMenuOpen}
            uploadMenuOpen={uploadMenuOpen}
            uploadMenuRef={uploadMenuRef}
          />
        </>
      )}
    />
  )
}
