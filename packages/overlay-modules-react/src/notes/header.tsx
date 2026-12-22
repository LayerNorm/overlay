'use client'
import { Button } from '@overlay/ui/primitives'
import { unstyledButton } from '@overlay/ui/control-reset'
import type { ChangeEvent, KeyboardEvent, ReactNode } from 'react'
import { ArrowLeft, FolderOpen, Maximize2, MessageCircle, MoveHorizontal, PanelRightOpen, Plus, Trash2 } from 'lucide-react'
import type { NotebookNote } from '@overlay/app-core'
import {
  AppScreenHeader,
  AppScreenSidePanelActions,
  AppScreenSidePanelClose,
  AppScreenSidePanelHeader,
  AppScreenSidePanelTitle,
} from '../shell'

export interface NotebookHeaderProps {
  activeNote: NotebookNote | null
  loading?: boolean
  title: string
  projectName?: string
  isDirty?: boolean
  agentPanelOpen?: boolean
  exportMenu?: ReactNode
  assistantHeader?: ReactNode
  leading?: ReactNode
  hideBackButton?: boolean
  hideActions?: boolean
  /** Whether the page uses the full surface width instead of the centered reading column. */
  fullWidth?: boolean
  onToggleFullWidth?: () => void
  onDeleteNote?: () => void
  onBackToFiles: () => void
  onCreateNote: () => void
  /** @deprecated The title is edited on the note page; kept so existing hosts still type-check. */
  onTitleChange?: (event: ChangeEvent<HTMLInputElement>) => void
  /** @deprecated See `onTitleChange`. */
  onTitleBlur?: () => void
  /** @deprecated See `onTitleChange`. */
  onTitleKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
  onToggleAgentPanel: () => void
}

export function NotebookHeader({
  activeNote,
  loading,
  title,
  projectName,
  isDirty,
  agentPanelOpen,
  exportMenu,
  assistantHeader,
  leading,
  hideBackButton,
  hideActions,
  fullWidth,
  onToggleFullWidth,
  onDeleteNote,
  onBackToFiles,
  onCreateNote,
  onToggleAgentPanel,
}: NotebookHeaderProps) {
  if (!activeNote && loading) {
    return (
      <AppScreenHeader aria-busy="true">
        <span className="sr-only">Loading note</span>
      </AppScreenHeader>
    )
  }

  if (!activeNote) {
    return (
      <AppScreenHeader
        title="Notes"
        views
        actions={!hideActions ? (
          <Button variant="primary" size="sm" type="submit"
            onClick={onCreateNote}
          >
            <Plus size={14} />
            New note
          </Button>
        ) : undefined}
      />
    )
  }

  return (
    <AppScreenHeader
      leading={(
        <>
          {leading}
          {!hideBackButton ? (
            <NotebookHeaderIconButton title="Back to files" onClick={onBackToFiles}>
              <ArrowLeft size={16} />
            </NotebookHeaderIconButton>
          ) : null}
        </>
      )}
      // The title is edited on the page itself; the pill only names it.
      title={title || 'Untitled'}
      metadata={isDirty ? 'Unsaved' : undefined}
      actions={!hideActions ? (
        <NotebookHeaderActions
          projectName={projectName}
          agentPanelOpen={agentPanelOpen}
          exportMenu={exportMenu}
          fullWidth={fullWidth}
          onToggleFullWidth={onToggleFullWidth}
          onDeleteNote={onDeleteNote}
          onToggleAgentPanel={onToggleAgentPanel}
        />
      ) : null}
    >
      {agentPanelOpen ? assistantHeader : null}
    </AppScreenHeader>
  )
}

interface NotebookHeaderIconButtonProps {
  className?: string
  active?: boolean
  label?: string
  title: string
  onClick: () => void
  children: ReactNode
}

function NotebookHeaderIconButton({ active, label, title, className, onClick, children }: NotebookHeaderIconButtonProps) {
  return (
    <Button variant="ghost" size="icon" type="button" onClick={onClick} title={title} aria-label={label ?? title} aria-pressed={active} className={className}>
      {children}
    </Button>
  )
}

interface NotebookHeaderActionsProps {
  projectName?: string
  agentPanelOpen?: boolean
  exportMenu?: ReactNode
  fullWidth?: boolean
  onToggleFullWidth?: () => void
  onDeleteNote?: () => void
  onToggleAgentPanel: () => void
}

function NotebookHeaderActions({
  projectName,
  agentPanelOpen,
  exportMenu,
  fullWidth,
  onToggleFullWidth,
  onDeleteNote,
  onToggleAgentPanel,
}: NotebookHeaderActionsProps) {
  return (
    <>
      {projectName && (
        <span className="flex items-center gap-1 whitespace-nowrap rounded-full border border-(--border) bg-(--surface-subtle) px-2 py-0.5 text-[10px] text-(--muted)">
          <FolderOpen size={9} />
          {projectName}
        </span>
      )}
      {onToggleFullWidth ? (
        <NotebookHeaderIconButton
          label={fullWidth ? 'Use reading width' : 'Use full width'}
          title={fullWidth ? 'Reading width' : 'Full width'}
          className="max-md:hidden"
          active={fullWidth}
          onClick={onToggleFullWidth}
        >
          <MoveHorizontal size={16} />
        </NotebookHeaderIconButton>
      ) : null}
      {onDeleteNote ? (
        <NotebookHeaderIconButton label="Delete note" title="Delete note" onClick={onDeleteNote}>
          <Trash2 size={16} />
        </NotebookHeaderIconButton>
      ) : null}
      <NotebookHeaderIconButton
        label={agentPanelOpen ? 'Close note assistant' : 'Open note assistant'}
        title="Note assistant"
        active={agentPanelOpen}
        onClick={onToggleAgentPanel}
      >
        <MessageCircle size={16} />
      </NotebookHeaderIconButton>
      {/* Overflow menu sits last: it is the catch-all, so it belongs at the
          edge rather than between the direct actions. */}
      {exportMenu}
    </>
  )
}

export interface NotebookAgentHeaderProps {
  modelPicker: ReactNode
  /** Floating overlays the note; sidebar docks the panel as a column. */
  presentation?: 'floating' | 'sidebar'
  onPresentationChange?: (presentation: 'floating' | 'sidebar') => void
  onClose: () => void
}

export function NotebookAgentHeader({
  modelPicker,
  presentation,
  onPresentationChange,
  onClose,
}: NotebookAgentHeaderProps) {
  const nextPresentation = presentation === 'floating' ? 'sidebar' : 'floating'
  const presentationLabel = presentation === 'floating' ? 'Dock as side panel' : 'Show as floating panel'
  return (
    <AppScreenSidePanelHeader>
      <AppScreenSidePanelTitle title="Assistant" />
      <AppScreenSidePanelActions className="gap-2">
        {modelPicker}
        {presentation && onPresentationChange ? (
          <Button variant="ghost"
            type="button"
            onClick={() => onPresentationChange(nextPresentation)}
            className={unstyledButton("inline-flex h-7 w-7 items-center justify-center rounded-md text-(--muted) transition-colors hover:bg-(--surface-subtle) hover:text-(--foreground)")}
            aria-label={presentationLabel}
            title={presentationLabel}
          >
            {presentation === 'floating'
              ? <PanelRightOpen size={14} strokeWidth={1.8} />
              : <Maximize2 size={14} strokeWidth={1.8} />}
          </Button>
        ) : null}
        <AppScreenSidePanelClose label="Close note assistant" onClose={onClose} />
      </AppScreenSidePanelActions>
    </AppScreenSidePanelHeader>
  )
}
