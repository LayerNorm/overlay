import React, { act } from 'react'
import { createRequire } from 'node:module'
import { afterEach, expect, test, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  authenticated: true, copies: vi.fn(), directory: vi.fn(), mutate: vi.fn(), push: vi.fn(), replace: vi.fn(),
  pathname: '/app/agents', search: null as URLSearchParams | null,
  buildHref: (_id: string | null, path: string, _scope?: 'personal' | 'workspace'): string => path,
}))
vi.mock('@/hooks/use-agent-directory', () => ({ useAgentDirectory: mocks.directory, useEnsurePersonalChief: () => {} }))
vi.mock('@/hooks/use-agent-needs-model', () => ({ useAgentNeedsModel: () => false }))
vi.mock('@/hooks/use-workspace-scope', () => ({ useWorkspacePlanTier: () => 'paid' }))
vi.mock('@/hooks/use-solo-workspace', () => ({ useIsSoloWorkspace: () => true }))
vi.mock('@/hooks/use-workspace-href', () => ({ useWorkspaceHref: () => mocks.buildHref }))
vi.mock('@/contexts/WorkspaceContext', () => ({ useOptionalWorkspace: () => null }))
vi.mock('@/components/orb/Creature', () => ({ AgentCreature: () => null }))
vi.mock('@/shared/app/archive-toast', () => ({ announceArchived: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  usePathname: () => mocks.pathname,
  useSearchParams: () => mocks.search,
}))
vi.mock('@overlay/ui/primitives', () => {
  const Pass = ({ children }: { children: React.ReactNode }) => <>{children}</>
  return {
  SidebarMenu: 'ul', SidebarMenuItem: 'li',
  SidebarMenuButton: 'button', SidebarMenuAction: 'button', SidebarMenuSubButton: 'button',
  SidebarMenuSubItem: 'li', Button: 'button', ItemContextMenu: Pass, TooltipProvider: Pass, Tooltip: Pass, TooltipTrigger: Pass, TooltipContent: () => null, toast: { error: vi.fn() },
  }
})
vi.mock('@/components/dialogs/item-dialogs', () => ({ shareItem: vi.fn(), renameItem: vi.fn() }))
vi.mock('@/components/dialogs/confirm-action', () => ({ confirmAction: vi.fn() }))
vi.mock('convex/react', () => ({
  useConvexAuth: () => ({ isAuthenticated: mocks.authenticated, isLoading: !mocks.authenticated }),
  useMutation: () => mocks.mutate,
  useConvex: () => ({}),
  useQuery: () => undefined,
  useQueries(queries: Record<string, unknown>) {
    // Convex useSubscription schedules a render-phase update when its query object changes.
    const [previous, setPrevious] = React.useState(queries)
    if (previous !== queries) setPrevious(queries)
    return queries.copies ? { copies: mocks.copies() } : {}
  },
}))

import { AgentsInlinePanel } from './AppSidebarAgentsPanel'

const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: React.ReactElement): {
    update(element: React.ReactElement): void
    unmount(): void
    toJSON(): unknown
    root: { findAllByType(type: string): Array<{ props: { className?: string; onClick?: () => void } }> }
  }
}

afterEach(() => vi.unstubAllGlobals())

test('loading, unavailable directories and workspace switches settle without a render loop in either activity mode', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', new EventTarget())
  mocks.directory.mockImplementation(() => ({ agents: null, status: 'loading', viewerPrincipalId: null }))
  let renderer!: ReturnType<typeof create>
  try {
    await act(() => { renderer = create(<AgentsInlinePanel workspaceId={null} />) })
    await act(() => renderer.update(<AgentsInlinePanel workspaceId="workspace_1" />))
    await act(() => renderer.update(<AgentsInlinePanel workspaceId="workspace_1" />))
    await act(() => renderer.update(<AgentsInlinePanel workspaceId="workspace_1" activityOnly />))
    mocks.directory.mockImplementation(() => ({ agents: [], status: 'unavailable', viewerPrincipalId: null }))
    await act(() => renderer.update(<AgentsInlinePanel workspaceId="workspace_1" activityOnly />))
    expect(JSON.stringify(renderer.toJSON())).toContain('No activity yet')
    await act(() => renderer.update(<AgentsInlinePanel workspaceId="workspace_2" />))
    expect(JSON.stringify(renderer.toJSON())).toContain('No agents yet')
  } finally {
    if (renderer) await act(() => renderer.unmount())
  }
})

test('clicking an agent only expands its threads and never navigates', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', new EventTarget())
  mocks.push.mockClear()
  mocks.mutate.mockClear()
  mocks.directory.mockReturnValue({
    status: 'ready', viewerPrincipalId: 'viewer',
    agents: ['alpha', 'beta'].map(id => ({ id, name: id, principalId: id, createdByPrincipalId: 'viewer', visibility: 'workspace' })),
  })
  let renderer!: ReturnType<typeof create>
  try {
    await act(() => { renderer = create(<AgentsInlinePanel workspaceId="workspace_1" />) })
    const rows = () => renderer.root.findAllByType('button').filter(row => row.props.className?.includes('h-12'))
    expect(JSON.stringify(renderer.toJSON())).not.toContain('Loading alpha threads')
    await act(() => { rows()[0].props.onClick?.() })
    expect(JSON.stringify(renderer.toJSON())).toContain('Loading alpha threads')
    await act(() => { rows()[1].props.onClick?.() })
    expect(mocks.push).not.toHaveBeenCalled()
    expect(mocks.replace).not.toHaveBeenCalled()
    expect(mocks.mutate).not.toHaveBeenCalled()
    // A second click collapses again.
    await act(() => { rows()[0].props.onClick?.() })
    expect(JSON.stringify(renderer.toJSON())).not.toContain('Loading alpha threads')
  } finally {
    if (renderer) await act(() => renderer.unmount())
  }
})

test('an agent wears one badge for what matters most, and none when nothing is going on', async () => {
  const { AgentStatusBadge } = await import('./sidebar/ThreadActivityIndicator')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let renderer!: ReturnType<typeof create>
  await act(() => { renderer = create(<AgentStatusBadge activity={[]} />) })
  expect(renderer.toJSON()).toBeNull()
  await act(() => renderer.update(<AgentStatusBadge activity={[{ conversationId: 'c', status: 'idle' }]} />))
  expect(renderer.toJSON()).toBeNull()
  await act(() => renderer.update(<AgentStatusBadge activity={[{ conversationId: 'c', status: 'working' }, { conversationId: 'd', status: 'ready' }]} />))
  expect(JSON.stringify(renderer.toJSON())).toContain('"data-status":"ready"')
  await act(() => renderer.update(<AgentStatusBadge activity={['a', 'b'].map((conversationId) => ({ conversationId, status: 'needs_input' as const }))} />))
  expect(JSON.stringify(renderer.toJSON())).toMatch(/"data-status":"needs_input".*"2"/)
  await act(() => renderer.unmount())
})

test('each mode lists the agents its visibility puts there', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', new EventTarget())
  mocks.directory.mockReturnValue({
    status: 'ready', viewerPrincipalId: 'viewer',
    agents: [
      { id: 'overlay', name: 'Overlay', principalId: 'p0', createdByPrincipalId: 'other', agentRole: 'workspace_chief', visibility: 'workspace' },
      { id: 'chief', name: 'My Chief', principalId: 'p1', createdByPrincipalId: 'viewer', agentRole: 'personal_chief', visibility: 'creator' },
      { id: 'private', name: 'Private', principalId: 'p2', createdByPrincipalId: 'viewer', visibility: 'creator' },
      { id: 'shared', name: 'Shared', principalId: 'p3', createdByPrincipalId: 'viewer', visibility: 'workspace' },
    ],
  })
  let renderer!: ReturnType<typeof create>
  try {
    await act(() => { renderer = create(<AgentsInlinePanel workspaceId="workspace_1" />) })
    const workspace = JSON.stringify(renderer.toJSON())
    expect(workspace).toContain('Overlay')
    expect(workspace).toContain('Shared')
    expect(workspace).not.toContain('My Chief')
    expect(workspace).not.toContain('Private')
    await act(() => renderer.update(<AgentsInlinePanel workspaceId="workspace_1" view="personal" />))
    const personal = JSON.stringify(renderer.toJSON())
    expect(personal).toContain('My Chief')
    expect(personal).toContain('Private')
    expect(personal).not.toContain('Shared')
    expect(personal).not.toContain('Overlay')
  } finally {
    if (renderer) await act(() => renderer.unmount())
  }
})

test.each([
  { name: 'a workspace id link with no scope', pathname: '/app/w/workspace_1/agents', handle: undefined, scope: null, redirects: true },
  { name: 'a workspace id link with the wrong scope', pathname: '/app/w/workspace_1/agents', handle: undefined, scope: 'personal', redirects: true },
  { name: 'a workspace id link with the right scope', pathname: '/app/w/workspace_1/agents', handle: undefined, scope: 'workspace', redirects: false },
  { name: 'a handle link with the wrong scope', pathname: '/w/team/personal/agents', handle: 'team', scope: null, redirects: true },
  { name: 'a handle link with the right scope', pathname: '/w/team/workspace/agents', handle: 'team', scope: null, redirects: false },
])('$name opens the same agent and thread', async ({ pathname, handle, scope, redirects }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', new EventTarget())
  const { buildWorkspaceHrefForContext } = await vi.importActual<typeof import('@/hooks/use-workspace-href')>('@/hooks/use-workspace-href')
  const workspace = {
    id: 'workspace_1', name: 'Team', slug: 'team', kind: 'organization' as const, status: 'active' as const,
    role: 'owner' as const, routingHandle: handle,
  }
  const initial = { pathname: mocks.pathname, search: mocks.search, buildHref: mocks.buildHref }
  mocks.pathname = pathname
  mocks.search = new URLSearchParams({ agent: 'shared', id: 'thread-1', message: 'm1', ...(scope ? { scope } : {}) })
  mocks.buildHref = (workspaceId, href, nextScope) => buildWorkspaceHrefForContext({
    workspaceId, href, scope: nextScope, currentScope: 'workspace',
    target: handle ? { kind: 'handle', value: handle } : { kind: 'id', value: 'workspace_1' },
    workspaces: [workspace], activeWorkspace: workspace,
  })
  mocks.replace.mockClear()
  mocks.directory.mockReturnValue({
    status: 'ready', viewerPrincipalId: 'viewer',
    agents: [{ id: 'shared', name: 'Shared', principalId: 'p3', createdByPrincipalId: 'viewer', visibility: 'workspace' }],
  })
  let renderer!: ReturnType<typeof create>
  try {
    await act(() => { renderer = create(<AgentsInlinePanel workspaceId="workspace_1" />) })
    if (!redirects) {
      expect(mocks.replace).not.toHaveBeenCalled()
      return
    }
    expect(mocks.replace).toHaveBeenCalledOnce()
    const href = mocks.replace.mock.calls[0]![0] as string
    expect(href.split('?')).toHaveLength(2)
    const url = new URL(href, 'https://overlay.invalid')
    expect(Object.fromEntries(['agent', 'id', 'message'].map(key => [key, url.searchParams.get(key)])))
      .toEqual({ agent: 'shared', id: 'thread-1', message: 'm1' })
    if (handle) expect(url.pathname).toBe('/w/team/workspace/agents')
    else expect(url.searchParams.getAll('scope')).toEqual(['workspace'])
  } finally {
    if (renderer) await act(() => renderer.unmount())
    Object.assign(mocks, initial)
  }
})

test('synced copies wait for authentication and recover without replacing the sidebar', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', new EventTarget())
  mocks.directory.mockReturnValue({ status: 'ready', viewerPrincipalId: 'viewer', agents: [
    { id: 'alpha', name: 'Alpha', principalId: 'alpha', createdByPrincipalId: 'viewer', visibility: 'workspace' },
  ] })
  mocks.authenticated = false
  mocks.copies.mockClear().mockReturnValue(new Error('private server diagnostics'))
  let renderer!: ReturnType<typeof create>
  const panel = () => <AgentsInlinePanel workspaceId="workspace_1" />
  try {
    await act(() => { renderer = create(panel()) })
    expect(mocks.copies).not.toHaveBeenCalled()
    mocks.authenticated = true
    await act(() => renderer.update(panel()))
    const failed = JSON.stringify(renderer.toJSON())
    expect(failed).toContain('Alpha')
    expect(failed).toContain('Synced threads are temporarily unavailable')
    expect(failed).not.toContain('private server diagnostics')
    mocks.copies.mockReturnValue([])
    await act(() => renderer.update(panel()))
    expect(JSON.stringify(renderer.toJSON())).not.toContain('temporarily unavailable')
  } finally {
    mocks.authenticated = true
    mocks.copies.mockReset()
    if (renderer) await act(() => renderer.unmount())
  }
})
