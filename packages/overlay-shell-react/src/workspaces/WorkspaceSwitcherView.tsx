'use client'

import { unstyledButton } from '@overlay/ui/control-reset'

import { useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { Check, ChevronDown, Loader2, Plus, RefreshCw } from 'lucide-react'
import { CollapsibleSection, MenuItem, Popover, PopoverContent, PopoverTrigger, Button } from '@overlay/ui/primitives'
import { useShellAdapter } from '../adapter'
import type { ShellWorkspace, WorkspaceLifecycleStatus } from '../types'

type WorkspaceListProps = {
  status: WorkspaceLifecycleStatus
  workspaces: readonly ShellWorkspace[]
  activeWorkspaceId: string | null
  switchingWorkspaceId: string | null
  error: string | null
  renderAvatar(workspace: ShellWorkspace, size: 'sm' | 'md' | 'lg'): ReactNode
  onRetry(): void
  onSelectWorkspace(workspaceId: string): void
  onCreateRequest(): void
  /** Workspaces this person has been invited to and has not joined. */
  invitations?: readonly ShellInvitation[]
  joiningInvitationId?: string | null
  onJoin?(invitationId: string): void
}
export type ShellInvitation = { id: string; workspaceName: string; invitedBy?: string }

/** The menu is for switching, so it opens on the few workspaces used last and shows more when asked. */
const SHOWN_AT_FIRST = 4
const SHOWN_MORE = 10

export function WorkspaceList({
  status,
  workspaces,
  activeWorkspaceId,
  switchingWorkspaceId,
  error,
  renderAvatar,
  onRetry,
  onSelectWorkspace,
  onCreateRequest,
  invitations = [],
  joiningInvitationId,
  onJoin,
}: WorkspaceListProps) {
  const { Link } = useShellAdapter()
  const [limit, setLimit] = useState(SHOWN_AT_FIRST)
  // The workspace being used is always in sight, even when it was not the last one opened here.
  const ordered = [...workspaces].sort((left, right) => Number(right.id === activeWorkspaceId) - Number(left.id === activeWorkspaceId))
  const hidden = status === 'ready' ? Math.max(0, ordered.length - limit) : 0
  return (
    <>
      {status === 'loading' ? (
        // Laid out like the workspace `MenuItem`s below: small avatar, then the name.
        <div role="status" aria-label="Loading workspaces">
          {['60%', '45%'].map((width) => (
            <div key={width} className="flex items-center gap-2.5 px-3 py-1.5 text-xs" aria-hidden>
              <span className="ui-skeleton-line size-6 shrink-0 rounded-md" />
              <span className="min-w-0 flex-1">
                <span className="flex h-[1lh] items-center"><span className="ui-skeleton-line h-2.5 rounded-sm" style={{ width }} /></span>
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {status === 'error' ? (
        <div className="px-2 py-3 text-xs text-(--muted)">
          <p>{error ?? 'Could not load workspaces.'}</p>
          <Button variant="ghost"
            type="button"
            className={unstyledButton(`mt-2 inline-flex items-center gap-1.5 font-medium text-(--foreground)`)}
            onClick={onRetry}
          >
            <RefreshCw size={12} />
            Try again
          </Button>
        </div>
      ) : null}

      {status === 'ready' && workspaces.length === 0 ? (
        <div className="px-2 py-3 text-xs text-(--muted)">
          No workspaces yet. Create one to start collaborating.
        </div>
      ) : null}

      {status === 'ready' ? (
        <div className={limit > SHOWN_AT_FIRST ? 'max-h-[min(40vh,300px)] overflow-y-auto overscroll-contain' : undefined}>
          {ordered.slice(0, limit).map((workspace) => {
            const selected = workspace.id === activeWorkspaceId
            const switching = workspace.id === switchingWorkspaceId
            return (
              <MenuItem
                key={workspace.id}
                aria-pressed={selected}
                disabled={Boolean(switchingWorkspaceId)}
                className="rounded-lg py-1.5"
                title={workspace.memberLabel ? `${workspace.name} · ${workspace.memberLabel}` : workspace.name}
                onClick={() => onSelectWorkspace(workspace.id)}
              >
                {renderAvatar(workspace, 'sm')}
                <span className="min-w-0 flex-1 truncate font-medium text-(--foreground)">{workspace.name}</span>
                {switching ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : selected ? (
                  <Check size={13} className="text-(--foreground)" />
                ) : null}
              </MenuItem>
            )
          })}
        </div>
      ) : null}
      {hidden > 0 ? (
        <MenuItem className="rounded-lg text-(--muted)" onClick={() => setLimit((current) => current + SHOWN_MORE)}>
          <ChevronDown size={14} />
          Show more
        </MenuItem>
      ) : null}

      {invitations.map((invitation) => (
        <MenuItem key={invitation.id} className="rounded-lg py-1.5" disabled={Boolean(joiningInvitationId)} onClick={() => onJoin?.(invitation.id)}
          aria-label={`Join ${invitation.workspaceName}`}>
          <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-(--surface-subtle) text-[11px] font-semibold text-(--foreground)">{invitation.workspaceName.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-(--foreground)">{invitation.workspaceName}</span>
            {invitation.invitedBy ? <span className="block truncate text-[11px] text-(--muted)">{invitation.invitedBy} invited you</span> : null}
          </span>
          {joiningInvitationId === invitation.id ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" /> : <span className="text-xs font-medium text-(--foreground)">Join</span>}
        </MenuItem>
      ))}

      <MenuItem className="rounded-lg" onClick={onCreateRequest}>
        <Plus size={14} />
        Create workspace
      </MenuItem>
      <Button variant="ghost" className="w-full justify-start text-xs" asChild><Link href="/app/workspaces">All workspaces</Link></Button>
    </>
  )
}

type WorkspaceSwitcherMenuProps = WorkspaceListProps & {
  isFooter: boolean
  compact: boolean
  menuRef: RefObject<HTMLDivElement | null>
  activeWorkspaceName?: string
  actionError: string | null
  accountHeader?: ReactNode
  accountMenu?: ReactNode
}

const DESKTOP_VIEWPORT = '(min-width: 768px)'

export function subscribeToWorkspaceMenuViewport(onChange: () => void) {
  const viewport = window.matchMedia(DESKTOP_VIEWPORT)
  viewport.addEventListener('change', onChange)
  return () => viewport.removeEventListener('change', onChange)
}

export function getFooterWorkspaceMenuSide() {
  return window.matchMedia(DESKTOP_VIEWPORT).matches ? 'right' : 'top'
}

const getServerFooterWorkspaceMenuSide = () => 'right' as const

function WorkspaceSwitcherMenu({
  isFooter,
  compact,
  menuRef,
  activeWorkspaceName,
  actionError,
  accountHeader,
  accountMenu,
  ...workspaceListProps
}: WorkspaceSwitcherMenuProps) {
  const footerSide = useSyncExternalStore(
    subscribeToWorkspaceMenuViewport,
    getFooterWorkspaceMenuSide,
    getServerFooterWorkspaceMenuSide,
  )
  return (
    <PopoverContent
      ref={menuRef}
      side={isFooter ? footerSide : 'bottom'}
      align={isFooter ? 'end' : compact ? 'end' : 'start'}
      aria-label={isFooter ? 'Workspace and account' : 'Workspaces'}
      className="w-[min(280px,calc(100vw-16px))] p-1"
    >
      {accountHeader ? <div className="border-b border-(--border) pb-1">{accountHeader}</div> : null}
      <CollapsibleSection
        label="Workspaces"
        defaultOpen
        headerClassName="px-2 py-1.5 tracking-[0.08em]"
        contentClassName="pb-0"
        collapsedSummary={activeWorkspaceName}
      >
        <WorkspaceList {...workspaceListProps} />
      </CollapsibleSection>
      {actionError ? (
        <p role="alert" className="px-3 pb-2 pt-1 text-[11px] text-red-500">
          {actionError}
        </p>
      ) : null}
      {accountMenu}
    </PopoverContent>
  )
}

type WorkspaceSwitcherTriggerProps = {
  open: boolean
  compact: boolean
  isFooter: boolean
  status: WorkspaceLifecycleStatus
  activeWorkspace: ShellWorkspace | null
  renderAvatar(workspace: ShellWorkspace, size: 'sm' | 'md' | 'lg'): ReactNode
  userAvatar?: ReactNode
  userLabel?: string
}

function triggerButtonClassName(isFooter: boolean, compact: boolean): string {
  if (isFooter) {
    return `w-full gap-2 px-2 py-1.5 ${compact ? 'justify-center' : ''}`
  }
  if (compact) return 'h-9 max-w-full gap-2 px-2'
  return 'h-10 w-full gap-2.5 px-1.5'
}

function triggerWorkspaceLabel(
  status: WorkspaceLifecycleStatus,
  activeWorkspace: ShellWorkspace | null,
): string {
  if (status === 'loading') return 'Loading workspace…'
  return activeWorkspace?.name ?? 'Choose a workspace'
}

/** The footer is the person's account, so their name comes first; the header switcher leads with the workspace. */
function triggerLabels({ compact, isFooter, userLabel, status, activeWorkspace }: {
  compact: boolean
  isFooter: boolean
  userLabel: string | undefined
  status: WorkspaceLifecycleStatus
  activeWorkspace: ShellWorkspace | null
}): { label: string; secondaryLabel?: string | null } {
  const workspace = triggerWorkspaceLabel(status, activeWorkspace)
  if (isFooter) return userLabel ? { label: userLabel, secondaryLabel: workspace } : { label: workspace }
  return { label: workspace, secondaryLabel: compact ? null : userLabel ?? activeWorkspace?.role }
}

function WorkspaceSwitcherTriggerAvatar({
  compact,
  isFooter,
  activeWorkspace,
  renderAvatar,
  userAvatar,
}: {
  compact: boolean
  isFooter: boolean
  activeWorkspace: ShellWorkspace | null
  renderAvatar(workspace: ShellWorkspace, size: 'sm' | 'md' | 'lg'): ReactNode
  userAvatar?: ReactNode
}) {
  if (userAvatar) return <span className="flex shrink-0 items-center justify-center">{userAvatar}</span>
  if (activeWorkspace) {
    return renderAvatar(activeWorkspace, compact || isFooter ? 'sm' : 'md')
  }
  return (
    // The shape of the workspace avatar it stands in for (`sm` or `md`).
    <span className={`ui-skeleton-line shrink-0 ${compact || isFooter ? 'size-6 rounded-md' : 'size-8 rounded-lg'}`} />
  )
}

function WorkspaceSwitcherTriggerLabels({
  label,
  secondaryLabel,
}: {
  label: string
  secondaryLabel?: string | null
}) {
  return (
    <span className="min-w-0 flex-1">
      <span className={`block truncate font-medium text-(--foreground) text-[13px]`}>
        {label}
      </span>
      {secondaryLabel ? (
        <span className="block truncate text-[11.5px] leading-4 text-(--muted)">
          {secondaryLabel}
        </span>
      ) : null}
    </span>
  )
}

function WorkspaceSwitcherTrigger({
  open,
  compact,
  isFooter,
  status,
  activeWorkspace,
  renderAvatar,
  userAvatar,
  userLabel,
}: WorkspaceSwitcherTriggerProps) {
  return (
    <PopoverTrigger asChild>
      <Button variant="ghost"
        type="button"
        aria-label={isFooter ? 'Workspace and account menu' : 'Switch workspace'}
        aria-expanded={open}
        className={unstyledButton(`group flex min-w-0 items-center rounded-lg text-left transition-colors hover:bg-(--surface-subtle) ${triggerButtonClassName(isFooter, compact)}`)}
      >
        <WorkspaceSwitcherTriggerAvatar
          compact={compact}
          isFooter={isFooter}
          activeWorkspace={activeWorkspace}
          renderAvatar={renderAvatar}
          userAvatar={userAvatar}
        />
        {!compact ? (
          <WorkspaceSwitcherTriggerLabels
            {...triggerLabels({ compact, isFooter, userLabel, status, activeWorkspace })}
          />
        ) : null}
        {!compact ? (
          <ChevronDown
            size={13}
            className={`shrink-0 text-(--muted-light) transition-transform ${open ? 'rotate-180' : ''}`}
          />
        ) : null}
      </Button>
    </PopoverTrigger>
  )
}

export type WorkspaceSwitcherViewProps = {
  rootRef: RefObject<HTMLDivElement | null>
  menuRef: RefObject<HTMLDivElement | null>
  open: boolean
  compact: boolean
  placement: 'header' | 'footer'
  accountHeader?: ReactNode
  accountMenu?: ReactNode
  userAvatar?: ReactNode
  userLabel?: string
  renderAvatar(workspace: ShellWorkspace, size: 'sm' | 'md' | 'lg'): ReactNode
  status: WorkspaceLifecycleStatus
  workspaces: readonly ShellWorkspace[]
  activeWorkspace: ShellWorkspace | null
  activeWorkspaceId: string | null
  switchingWorkspaceId: string | null
  error: string | null
  actionError: string | null
  refresh(): void
  onSelectWorkspace(workspaceId: string): void
  onCreateRequest(): void
  invitations?: readonly ShellInvitation[]
  joiningInvitationId?: string | null
  onJoin?(invitationId: string): void
  onOpenChange(open: boolean): void
}

export function WorkspaceSwitcherView({
  rootRef,
  menuRef,
  open,
  compact,
  placement,
  accountHeader,
  accountMenu,
  userAvatar,
  userLabel,
  renderAvatar,
  status,
  workspaces,
  activeWorkspace,
  activeWorkspaceId,
  switchingWorkspaceId,
  error,
  actionError,
  refresh,
  onSelectWorkspace,
  onCreateRequest,
  invitations,
  joiningInvitationId,
  onJoin,
  onOpenChange,
}: WorkspaceSwitcherViewProps) {
  const isFooter = placement === 'footer'

  // Footer hosts the account control. Never unmount it while workspaces are idle
  // (first paint before the client session enables the workspace provider).
  if (status === 'idle' && !isFooter && !accountMenu && !accountHeader) return null

  return (
    <>
      <Popover open={open} onOpenChange={onOpenChange}>
        <div ref={rootRef} className="relative min-w-0">
          <WorkspaceSwitcherTrigger
            open={open}
            compact={compact}
            isFooter={isFooter}
            status={status}
            activeWorkspace={activeWorkspace}
            renderAvatar={renderAvatar}
            userAvatar={userAvatar}
            userLabel={userLabel}
          />
          <WorkspaceSwitcherMenu
            compact={compact}
            isFooter={isFooter}
            menuRef={menuRef}
            activeWorkspaceName={activeWorkspace?.name}
            actionError={actionError}
            accountHeader={accountHeader}
            accountMenu={accountMenu}
            renderAvatar={renderAvatar}
            status={status}
            workspaces={workspaces}
            activeWorkspaceId={activeWorkspaceId}
            switchingWorkspaceId={switchingWorkspaceId}
            error={error}
            onRetry={refresh}
            onSelectWorkspace={onSelectWorkspace}
            onCreateRequest={onCreateRequest}
            invitations={invitations}
            joiningInvitationId={joiningInvitationId}
            onJoin={onJoin}
          />
        </div>
      </Popover>
    </>
  )
}
