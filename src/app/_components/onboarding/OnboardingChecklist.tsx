'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, X } from 'lucide-react'
import { useConvexAuth, useQueries, type RequestForQueries } from '@/components/providers/convex-hooks'
import type { ConnectedIntegrationsResponse } from '@overlay/app-core'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@overlay/ui/primitives'
import { useByokModels } from '@/components/providers/useByokModels'
import { isApiKeySubscriptionConnection } from '@/shared/ai/gateway/subscription-providers'
import { isOverlayDesktopUserAgent } from '@/shared/auth/desktop-home'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import type { FunctionReturnType } from 'convex/server'
import { api } from '../../../../convex/_generated/api'
import { InviteWorkspaceDialog } from '@/features/workspaces/components/WorkspaceManagementDialogs'
import { workspaceManagementClient } from '@/features/workspaces/lib/workspace-client'
import { CHECKLIST_ITEMS, checklistDone, checklistVisible, markChecklistItemDone, orderedChecklistItems, readChecklist, writeChecklist, type ChecklistItemId, type ChecklistState } from './onboarding-checklist-state'
import { trackOnboarding } from './onboarding-analytics'

function ProgressRing({ value }: { value: number }) {
  const circumference = 2 * Math.PI * 7
  return <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden className="shrink-0 -rotate-90">
    <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
    <circle cx="9" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
      strokeDasharray={circumference} strokeDashoffset={circumference * (1 - value)} />
  </svg>
}

/** "Get started n/7" above the mode switch, shown once setup is finished or skipped, until done or dismissed. */
export function OnboardingChecklist({ workspaceId, expanded, buildHref, navigate }: {
  workspaceId: string | null
  expanded: boolean
  buildHref(href: string): string
  navigate(href: string): void
}) {
  const [state, setState] = useState<ChecklistState | null>(null)
  const [open, setOpen] = useState(false)
  const [invite, setInvite] = useState<{ busy: boolean; error: string | null; path: string | null } | null>(null)
  useEffect(() => {
    if (!workspaceId) return
    const sync = () => setState(readChecklist(workspaceId))
    sync()
    window.addEventListener('overlay:onboarding-checklist', sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener('overlay:onboarding-checklist', sync); window.removeEventListener('storage', sync) }
  }, [workspaceId])
  const shown = Boolean(state && checklistVisible(state))
  const seen = useChecklistProgress(workspaceId, shown)
  const done = useMemo(() => state ? checklistDone(state, seen) : new Set<ChecklistItemId>(), [seen, state])
  const visible = Boolean(state && checklistVisible(state, done))
  const update = useCallback((change: (current: ChecklistState) => ChecklistState) => {
    if (!workspaceId) return
    const next = change(readChecklist(workspaceId))
    writeChecklist(workspaceId, next)
    setState(next)
  }, [workspaceId])
  // A step stays done once seen, even if it is later undone (a subscription disconnected, the desktop app closed).
  // Saved to storage only; its change event brings the state back in.
  const fresh = [...done].filter((id) => !state?.done.includes(id)).join(',')
  useEffect(() => {
    if (!workspaceId || !fresh) return
    const current = readChecklist(workspaceId)
    writeChecklist(workspaceId, { ...current, done: [...checklistDone(current, fresh.split(',') as ChecklistItemId[])] })
  }, [fresh, workspaceId])
  const sendInvite = async (input: { email: string; role: 'member' | 'admin' }) => {
    if (!workspaceId) return
    setInvite((current) => current && { ...current, busy: true, error: null })
    try {
      const response = await workspaceManagementClient.invite(workspaceId, input)
      // Sending is what counts: the step is done before the invitation is accepted.
      markChecklistItemDone(workspaceId, 'invite')
      trackOnboarding('invite_sent', { surface: 'checklist', count: 1 })
      setInvite({ busy: false, error: null, path: response.invitePath ?? null })
    } catch (error) {
      setInvite((current) => current && { ...current, busy: false, error: error instanceof Error ? error.message : 'Could not create invitation.' })
    }
  }
  const inviteDialog = invite ? <InviteWorkspaceDialog open busy={invite.busy} error={invite.error} invitePath={invite.path}
    onOpenChange={(next) => { if (!next) setInvite(null) }} onInvite={sendInvite} /> : null
  if (!workspaceId || !state || !visible) return inviteDialog
  const progress = done.size / CHECKLIST_ITEMS.length
  const showTooltip = !state.tooltipSeen && !open
  // Opening a step only takes the member there; it is checked once they have really done it.
  const openItem = (id: ChecklistItemId, href: string) => {
    trackOnboarding('onboarding_checklist_item_clicked', { item: id })
    if (id === 'invite') {
      // Invite right here instead of sending people to settings.
      trackOnboarding('invite_prompt_shown', { surface: 'checklist' })
      setOpen(false)
      setInvite({ busy: false, error: null, path: null })
      return
    }
    setOpen(false)
    navigate(href === '/download' ? href : buildHref(href))
  }
  return (
    <div className="relative">
      <Popover open={open} onOpenChange={(next) => {
        setOpen(next)
        if (next) { trackOnboarding('onboarding_checklist_opened', { done: done.size }); if (!state.tooltipSeen) update((current) => ({ ...current, tooltipSeen: true })) }
      }}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={`Get started, ${done.size} of ${CHECKLIST_ITEMS.length} done`}
            className={expanded ? 'h-auto w-full justify-start gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] font-normal' : 'size-10 rounded-lg p-0'}>
            <ProgressRing value={progress} />
            {expanded ? <><span className="flex-1">Get started</span><span className="text-xs text-muted-foreground">{done.size}/{CHECKLIST_ITEMS.length}</span></> : null}
          </Button>
        </PopoverTrigger>
        <PopoverContent side="right" align="end" className="w-72 p-2">
          <div className="flex items-center justify-between px-2 pb-1.5 pt-1">
            <p className="text-sm font-medium">Get started with Overlay</p>
            <Button variant="ghost" size="sm" aria-label="Hide checklist" onClick={() => { update((current) => ({ ...current, dismissed: true })); setOpen(false) }}><X size={14} /></Button>
          </div>
          <ul>
            {orderedChecklistItems(state).map((item) => <li key={item.id}>
              <Button variant="ghost" size="sm" onClick={() => openItem(item.id, item.href)}
                className="h-auto w-full justify-start gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] font-normal">
                <span className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${done.has(item.id) ? 'border-transparent bg-(--foreground) text-(--background)' : 'border-(--border)'}`}>
                  {done.has(item.id) ? <Check size={10} strokeWidth={3} /> : null}
                </span>
                <span className={done.has(item.id) ? 'text-muted-foreground line-through' : ''}>{item.label}</span>
              </Button>
            </li>)}
          </ul>
        </PopoverContent>
      </Popover>
      {showTooltip ? <div role="status" className={`absolute z-50 w-60 ${expanded ? 'bottom-full left-0 mb-2' : 'bottom-0 left-full ml-3'} rounded-lg border border-(--border) bg-(--surface-elevated) p-3 text-xs shadow-lg`}>
        <p className="font-medium text-[13px]">Your setup checklist lives here</p>
        <p className="mt-1 text-muted-foreground">Invite teammates, import memories and connect your tools whenever you are ready.</p>
        <Button className="mt-2" variant="secondary" size="sm" onClick={() => update((current) => ({ ...current, tooltipSeen: true }))}>Got it</Button>
      </div> : null}
      {inviteDialog}
    </div>
  )
}

/**
 * The steps the member's own data shows as done: a message they sent, an invitation or teammate, a memory they added,
 * an active AI subscription, a connected app, Slack installed, and the desktop app in use. Read only while the
 * checklist shows; connected apps are read again when the window regains focus (they connect in another tab).
 */
function useChecklistProgress(workspaceId: string | null, enabled: boolean): ChecklistItemId[] {
  const { isAuthenticated, isLoading } = useConvexAuth()
  // Errors come back as values rather than thrown, so a failed read leaves a step unchecked instead of breaking the shell.
  const queries = useMemo(() => {
    const requests: RequestForQueries = {}
    if (enabled && workspaceId && isAuthenticated && !isLoading) {
      requests.progress = { query: api.onboarding.checklist.progress, args: { workspaceId } }
      requests.slack = { query: api.integrations.slack.status, args: { workspaceId } }
    }
    return requests
  }, [enabled, isAuthenticated, isLoading, workspaceId])
  const results = useQueries(queries)
  const progress = valueOf<FunctionReturnType<typeof api.onboarding.checklist.progress>>(results.progress)
  const slack = valueOf<FunctionReturnType<typeof api.integrations.slack.status>>(results.slack)
  const { connections } = useByokModels({ enabled })
  const subscribed = connections.some((connection) => (connection.providerId.startsWith('subscription:') || isApiKeySubscriptionConnection(connection)) && connection.status === 'active')
  const [tools, setTools] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let live = true
    const load = () => void overlayAppClient.integrations.get<ConnectedIntegrationsResponse>()
      .then((data) => { if (live) setTools((data.connected ?? []).length > 0) })
      .catch(() => {})
    load()
    window.addEventListener('focus', load)
    return () => { live = false; window.removeEventListener('focus', load) }
  }, [enabled])
  const desktop = typeof navigator !== 'undefined' && isOverlayDesktopUserAgent(navigator.userAgent)
  return useMemo(() => {
    const seen: ChecklistItemId[] = []
    if (progress?.firstTask) seen.push('first-task')
    if (progress?.invite) seen.push('invite')
    if (progress?.memories) seen.push('memories')
    if (subscribed) seen.push('subscription')
    if (tools) seen.push('tools')
    if (slack?.installation) seen.push('slack')
    if (desktop) seen.push('desktop')
    return seen
  }, [desktop, progress, slack, subscribed, tools])
}

function valueOf<T>(result: unknown): T | undefined {
  return result === undefined || result instanceof Error ? undefined : result as T
}
