'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { toast } from '@overlay/ui/primitives'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { usePanelScope } from '@/hooks/use-panel-scope'
import { buildWorkspaceHref, buildWorkspaceSwitchHref } from '@/shared/workspaces/routing'
import { workspaceMemberLabel } from '@/shared/workspaces/solo-workspace'
import { WorkspaceAvatar } from '@/components/identity/WorkspaceAvatar'
import { WorkspaceSwitcherView, type ShellWorkspace } from '@overlay/shell-react'
import { acceptInvitation } from '../lib/accept-invitation'
import { setNavigationOpen } from '@/components/layout/sidebar/tour-navigation'
import { openWorkspaceSetup } from '@/shared/workspaces/open-workspace-setup'
import type { WorkspaceSummary } from '@/shared/workspaces/types'

function toShellWorkspace(workspace: WorkspaceSummary): ShellWorkspace {
  return { ...workspace, memberLabel: workspaceMemberLabel(workspace) }
}

export function WorkspaceSwitcher({
  onNavigate,
  compact = false,
  placement = 'header',
  accountHeader,
  accountMenu,
  userAvatar,
  userLabel,
}: {
  onNavigate?: () => void
  compact?: boolean
  /** Footer opens right on desktop, above on mobile, and can host the account menu. */
  placement?: 'header' | 'footer'
  accountHeader?: ReactNode
  accountMenu?: ReactNode
  userAvatar?: ReactNode
  userLabel?: string
}) {
  const pathname = usePathname() ?? '/app/chat'
  const router = useRouter()
  const searchParams = useSearchParams()
  const currentScope = usePanelScope()
  const {
    status,
    workspaces,
    activeWorkspace,
    activeWorkspaceId,
    switchingWorkspaceId,
    error,
    refresh,
    invitations = [],
    rememberActiveWorkspace,
  } = useWorkspace()
  const [open, setOpen] = useState(false)
  const [joining, setJoining] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const shellWorkspaces = useMemo(() => workspaces.map(toShellWorkspace), [workspaces])
  const shellActiveWorkspace = activeWorkspace ? toShellWorkspace(activeWorkspace) : null

  useEffect(() => {
    function closeForAccountAction() {
      setOpen(false)
    }
    window.addEventListener('overlay:account-menu-action', closeForAccountAction)
    return () => window.removeEventListener('overlay:account-menu-action', closeForAccountAction)
  }, [])

  function selectWorkspace(workspaceId: string) {
    setOpen(false)
    if (workspaceId === activeWorkspaceId) return
    onNavigate?.()
    const destination = workspaces.find((workspace) => workspace.id === workspaceId)
    const search = new URLSearchParams(searchParams?.toString() ?? '')
    router.push(buildWorkspaceSwitchHref({
      workspaceId,
      handle: destination?.routingHandle,
      pathname,
      search: search.toString(),
      currentScope,
    }))
    rememberActiveWorkspace(workspaceId)
  }

  function create() {
    setOpen(false)
    onNavigate?.()
    // On a phone this menu sits in the drawer, which would cover the conversation.
    setNavigationOpen(false)
    openWorkspaceSetup()
  }

  /** Accepting opens the workspace, where a short welcome is waiting. */
  async function join(invitationId: string) {
    if (joining) return
    setJoining(invitationId)
    try {
      const joined = await acceptInvitation(invitationId)
      setNavigationOpen(false)
      setOpen(false)
      onNavigate?.()
      await refresh()
      router.push(buildWorkspaceHref(joined, '/app/agents'))
    } catch (joinError) {
      toast.error(joinError instanceof Error ? joinError.message : 'Could not accept this invitation.')
    } finally {
      setJoining(null)
    }
  }

  return (
    <WorkspaceSwitcherView
      rootRef={rootRef}
      menuRef={menuRef}
      open={open}
      compact={compact}
      placement={placement}
      accountHeader={accountHeader}
      accountMenu={accountMenu}
      userLabel={userLabel}
      userAvatar={userAvatar}
      renderAvatar={(workspace, size) => <WorkspaceAvatar workspace={workspace} size={size} />}
      status={status}
      workspaces={shellWorkspaces}
      activeWorkspace={shellActiveWorkspace}
      activeWorkspaceId={activeWorkspaceId}
      switchingWorkspaceId={switchingWorkspaceId}
      error={error}
      actionError={null}
      refresh={() => void refresh()}
      onSelectWorkspace={selectWorkspace}
      onCreateRequest={create}
      invitations={invitations}
      joiningInvitationId={joining}
      onJoin={(id) => void join(id)}
      onOpenChange={setOpen}
    />
  )
}
