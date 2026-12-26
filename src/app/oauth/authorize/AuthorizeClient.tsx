'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import type { WorkspaceBillingSummaryResponse, WorkspaceSummary } from '@overlay/workspace-contracts'
import { Button, Input, ListboxSelect, SegmentedControl } from '@overlay/ui/primitives'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { MCP_ACCESS_DESCRIPTION, MCP_ACCESS_LABEL, MCP_ACCESS_LEVELS, canGrantMcpAccess, isMcpAccessLevel, type McpAccessLevel } from '@/shared/mcp/access'
import { LandingAuthPageChrome } from '@/app/auth/_components/AuthPageChrome'
import { useSignInRedirect } from '../useSignInRedirect'

/** The workspace picker's last option: name a new workspace here, then connect the app to it. */
const NEW_WORKSPACE = '__new__'

type Plan = 'free' | 'personal' | 'teams' | null

/** What the chosen workspace's plan lets a connected app do, in one line. Null where billing is off. */
export function planLine(plan: Plan): string | null {
  if (plan === 'free') return 'Free: Personal scope only, and no cloud runs. The app can send you a link to upgrade.'
  if (plan === 'personal') return 'Personal: Personal scope only. Inviting people and Workspace scope need Teams.'
  if (plan === 'teams') return 'Teams: Personal and Workspace scope, so the app can work with your whole team.'
  return null
}

function planOf(summary: WorkspaceBillingSummaryResponse): Plan {
  const subscription = summary.subscription
  if (subscription.planKind !== 'paid' || subscription.status === 'canceled') return 'free'
  return subscription.planTier === 'teams' ? 'teams' : 'personal'
}

type Request = { clientId: string; redirectUri: string; state: string; codeChallenge: string; scope: string }

function readRequest(params: URLSearchParams): Request | null {
  const clientId = params.get('client_id') ?? ''
  const redirectUri = params.get('redirect_uri') ?? ''
  const codeChallenge = params.get('code_challenge') ?? ''
  if (!clientId || !redirectUri || !codeChallenge) return null
  if (params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256') return null
  return { clientId, redirectUri, codeChallenge, state: params.get('state') ?? '', scope: params.get('scope') ?? '' }
}

/**
 * An app that asks for one level starts on it. Apps that list every scope they know about (Claude, the MCP SDK)
 * are not asking for the maximum, so they, and apps that name none, start on the middle level.
 */
export function initialAccess(scope: string): McpAccessLevel {
  const requested = scope.split(/\s+/).map((entry) => entry.replace(/^mcp:/, '')).filter(isMcpAccessLevel)
  return requested.length === 1 ? requested[0]! : 'write'
}

/**
 * Setting up a workspace needs Admin, which is never chosen for the person: without this line, someone who asked an
 * agent to set Overlay up allows the middle level and only finds out when the agent is refused.
 */
export function shouldOfferAdmin(chosen: McpAccessLevel, role: string): boolean {
  return chosen !== 'admin' && canGrantMcpAccess('admin', role)
}

export function AuthorizeClient() {
  const params = useSearchParams()
  const request = readRequest(new URLSearchParams(params.toString()))
  const { ready } = useSignInRedirect()
  const [client, setClient] = useState<{ name: string; redirectHost: string } | null>(null)
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([])
  const [workspaceId, setWorkspaceId] = useState('')
  const [access, setAccess] = useState<McpAccessLevel>(() => initialAccess(request?.scope ?? ''))
  const [error, setError] = useState<string | null>(request ? null : 'This connection request is incomplete or not valid.')
  const [busy, setBusy] = useState(false)
  const [newName, setNewName] = useState('')
  const [plans, setPlans] = useState<Record<string, Plan>>({})
  const creating = workspaceId === NEW_WORKSPACE
  const role = creating ? 'owner' : workspaces.find((workspace) => workspace.id === workspaceId)?.role ?? 'member'
  const levels = MCP_ACCESS_LEVELS.filter((level) => canGrantMcpAccess(level, role))
  const chosen = levels.includes(access) ? access : 'full'
  const plan = creating ? 'free' : plans[workspaceId] ?? null

  // The plan line only explains; if billing can't be read, the page works without it.
  useEffect(() => {
    if (!ready || !workspaceId || creating || workspaceId in plans) return
    let cancelled = false
    void overlayAppClient.workspaces.billing(workspaceId).then(
      (summary) => { if (!cancelled) setPlans((current) => ({ ...current, [workspaceId]: summary.billingEnabled === false ? null : planOf(summary) })) },
      () => { if (!cancelled) setPlans((current) => ({ ...current, [workspaceId]: null })) },
    )
    return () => { cancelled = true }
  }, [ready, workspaceId, creating, plans])

  const clientId = request?.clientId
  const redirectUri = request?.redirectUri
  useEffect(() => {
    if (!ready || !clientId || !redirectUri) return
    let cancelled = false
    void Promise.all([
      overlayAppClient.mcpAccess.describeClient({ clientId, redirectUri }),
      overlayAppClient.workspaces.list(),
    ]).then(([described, list]) => {
      if (cancelled) return
      setClient(described)
      setWorkspaces(list.workspaces)
      setWorkspaceId(list.activeWorkspaceId || list.workspaces[0]?.id || '')
    }, (loadError: unknown) => {
      if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load this request.')
    })
    return () => { cancelled = true }
  }, [ready, clientId, redirectUri])

  const decide = async (decision: 'approve' | 'deny') => {
    if (!request || busy) return
    setBusy(true)
    setError(null)
    try {
      // A new workspace is made first, on Free; the app connects to it like any other.
      const targetId = decision === 'approve' && creating
        ? (await overlayAppClient.workspaces.create({ name: newName.trim() })).workspace.id
        : workspaceId
      const result = await overlayAppClient.mcpAccess.authorize({
        clientId: request.clientId, redirectUri: request.redirectUri, decision,
        ...(request.state ? { state: request.state } : {}),
        ...(decision === 'approve' ? { workspaceId: targetId, access: chosen, codeChallenge: request.codeChallenge } : {}),
      })
      window.location.assign(result.redirectUrl)
    } catch (decideError) {
      setError(decideError instanceof Error ? decideError.message : 'Could not complete the connection.')
      setBusy(false)
    }
  }

  return (
    <LandingAuthPageChrome>
      {error && !client ? (
        <div>
          <h1 className="font-serif text-2xl text-(--foreground)">Can&rsquo;t connect</h1>
          <p role="alert" className="mt-3 text-sm leading-6 text-(--muted)">{error}</p>
        </div>
      ) : !client ? (
        <p className="text-sm text-(--muted)">Loading…</p>
      ) : (
        <div className="space-y-6">
          <div>
            <h1 className="font-serif text-2xl leading-snug text-(--foreground)">{client.name} wants to use your Overlay workspace</h1>
            <p className="mt-2 text-sm leading-6 text-(--muted)">After you allow it, you&rsquo;ll go back to {client.redirectHost || client.name}. You can disconnect it any time in Settings → Connected apps.</p>
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium text-(--foreground)">Workspace</p>
            <ListboxSelect
              aria-label="Workspace"
              // Outside this page's wrapper the menu would lose the landing theme and stay light in dark mode.
              portal={false}
              value={workspaceId}
              options={[
                ...workspaces.map((workspace) => ({ value: workspace.id, label: workspace.name })),
                { value: NEW_WORKSPACE, label: 'New workspace…' },
              ]}
              onChange={setWorkspaceId}
            />
            {creating ? (
              <Input
                aria-label="New workspace name"
                className="mt-2"
                placeholder="Workspace name, e.g. Northwind"
                maxLength={80}
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
              />
            ) : null}
            {planLine(plan) ? <p className="mt-2 text-xs leading-5 text-(--muted)">{planLine(plan)}</p> : null}
          </div>
          <div>
            <p className="mb-1.5 text-xs font-medium text-(--foreground)">What it can do</p>
            <SegmentedControl
              ariaLabel="Access"
              layout="stretch"
              value={chosen}
              options={levels.map((level) => ({ value: level, label: MCP_ACCESS_LABEL[level] }))}
              onChange={setAccess}
            />
            <p className="mt-2 text-xs leading-5 text-(--muted)">{MCP_ACCESS_DESCRIPTION[chosen]}</p>
            {shouldOfferAdmin(chosen, role) ? (
              <div className="mt-3 flex items-center justify-between gap-3 rounded-lg bg-(--surface-subtle) py-2 pl-3 pr-2">
                <p className="text-xs leading-5 text-(--foreground)">Setting up your workspace? Creating agents and inviting people need Admin.</p>
                <Button variant="outline" size="sm" className="shrink-0" disabled={busy} onClick={() => setAccess('admin')}>Choose Admin</Button>
              </div>
            ) : null}
          </div>
          {error ? <p role="alert" className="text-xs text-red-500">{error}</p> : null}
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => void decide('deny')}>Cancel</Button>
            <Button variant="primary" className="flex-1" disabled={busy || !workspaceId || (creating && !newName.trim())} onClick={() => void decide('approve')}>{busy ? 'Connecting…' : 'Allow'}</Button>
          </div>
        </div>
      )}
    </LandingAuthPageChrome>
  )
}
