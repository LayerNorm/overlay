'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { usePathname, useRouter } from 'next/navigation'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import type { WorkspaceSummary } from '@overlay/workspace-contracts'
import { AppBootLoader } from '@/components/layout/AppBootLoader'
import { useAuth } from '@/contexts/AuthContext'
import { useWorkspace } from '@/contexts/WorkspaceContext'
import { useLeaveToAgents } from '@/hooks/use-leave-to-agents'
import type { OnboardingSession } from '@/shared/onboarding/session'
import { buildWorkspaceHref } from '@/shared/workspaces/routing'
import { api } from '../../../../../convex/_generated/api'
import { enableChecklist } from '../onboarding-checklist-state'
import { requestOnboarding } from '../onboarding-client'
import { rememberSetupDone } from '../setup-done'
import { listNames } from '../story/story-content'
import { onOpenWorkspaceSetup } from '@/shared/workspaces/open-workspace-setup'
import type { SetupEnd } from './WorkspaceSetup'

const WorkspaceSetup = dynamic(() => import('./WorkspaceSetup').then((mod) => ({ default: mod.WorkspaceSetup })), { loading: () => <AppBootLoader /> })
const WorkspaceWelcome = dynamic(() => import('./WorkspaceWelcome').then((mod) => ({ default: mod.WorkspaceWelcome })), { loading: () => <AppBootLoader /> })

/** What a workspace that still waits for its setup shows, once it is known whether the account's own setup is done. */
type Waiting = { workspaceId: string; show: 'setup' | 'nothing' } | { workspaceId: string; show: 'welcome'; account: OnboardingSession | null }

/**
 * Shows a workspace's setup over the app: when one is created from the menu, and once on first opening one that was
 * created elsewhere or joined by invitation. It sits outside the page that is keyed by workspace, so creating one and
 * moving to it does not interrupt the conversation. `children` gets whether the account's own setup must wait.
 */
export function WorkspaceSetupHost({ children }: { children(state: { hold: boolean }): ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const { user } = useAuth()
  const { activeWorkspace, createWorkspace, rememberActiveWorkspace } = useWorkspace()
  const finishSetup = useMutation(api.collaboration.directory.finishSetup)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<Pick<WorkspaceSummary, 'id' | 'name'> | null>(null)
  const [waiting, setWaiting] = useState<Waiting | null>(null)
  // Finished here; the live workspace list says so a moment later.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set())
  const setup = activeWorkspace?.setup
  // Settings stays reachable, since a plan that needs attention is fixed there.
  const pending = user && activeWorkspace && setup && !creating && !done.has(activeWorkspace.id) && !pathname?.endsWith('/settings') ? activeWorkspace : null
  const pendingId = pending?.id
  const kind = pending ? setup?.kind : undefined
  const decided = waiting && waiting.workspaceId === pendingId ? waiting : null
  const covering = creating || Boolean(pending && decided?.show !== 'nothing')
  const leave = useLeaveToAgents(router, pathname, covering)

  useEffect(() => onOpenWorkspaceSetup(() => { setCreated(null); setCreating(true) }), [])
  useEffect(() => {
    if (!pendingId || !kind) return
    const abort = new AbortController()
    void (async (): Promise<Waiting> => {
      let account = await requestOnboarding(pendingId, undefined, abort.signal)
      if (account.completed) return kind === 'create' ? { workspaceId: pendingId, show: 'setup' } : { workspaceId: pendingId, show: 'welcome', account: null }
      // A new account's own setup already asks for everything a workspace needs.
      if (kind === 'create') {
        void finishSetup({ workspaceId: pendingId }).catch(() => undefined)
        return { workspaceId: pendingId, show: 'nothing' }
      }
      account = await requestOnboarding(pendingId, { action: 'start' }, abort.signal)
      return { workspaceId: pendingId, show: 'welcome', account: account.session }
    })().then(
      (next) => { if (!abort.signal.aborted) setWaiting(next) },
      // The workspace opens as usual, and this is tried again on the next visit.
      () => { if (!abort.signal.aborted) setWaiting({ workspaceId: pendingId, show: 'nothing' }) },
    )
    return () => abort.abort()
  }, [finishSetup, kind, pendingId])

  const create = useCallback(async (name: string, idempotencyKey: string) => {
    const workspace = await createWorkspace({ name }, { idempotencyKey })
    // This person's account is set up, so the new workspace opens without checking first.
    rememberSetupDone(user?.id, workspace.id, true)
    setCreated(workspace)
    rememberActiveWorkspace(workspace.id)
    router.push(buildWorkspaceHref(workspace.id, '/app/agents'))
    return workspace
  }, [createWorkspace, rememberActiveWorkspace, router, user?.id])

  const role = useRef<'owner' | 'member'>('owner')
  useEffect(() => { role.current = kind === 'join' ? 'member' : 'owner' }, [kind])
  const end = useCallback((workspaceId: string, { finished, started, sent, unsent }: SetupEnd) => {
    enableChecklist(workspaceId, started, role.current)
    rememberSetupDone(user?.id, workspaceId, true)
    // Until this is saved, the next visit asks again.
    void finishSetup({ workspaceId }).catch(() => undefined)
    setDone((now) => new Set(now).add(workspaceId))
    setCreating(false)
    leave(buildWorkspaceHref(workspaceId, finished ? '/app/work' : '/app/agents'))
    if (unsent.length) toast.error(`${listNames(unsent)} could not be invited. Try again in Settings.`)
    if (sent) toast(sent === 1 ? 'Invite sent.' : `${sent} invites sent.`)
    if (!finished) toast('We can finish setting up anytime. What’s left is in the ring at the bottom of the sidebar.')
  }, [finishSetup, leave, user?.id])

  return <>
    <div className="contents" inert={covering}>{children({ hold: Boolean(pending && kind === 'join' && decided?.show !== 'nothing') })}</div>
    {creating ? <WorkspaceSetup key="new" workspace={created} onCreate={create} onCancel={() => setCreating(false)} onEnd={end} />
      : pending && !decided ? <AppBootLoader />
        : pending && decided?.show === 'setup' ? <WorkspaceSetup key={pending.id} workspace={pending} onCreate={create} onCancel={() => {}} onEnd={end} />
          : pending && decided?.show === 'welcome' ? <WorkspaceWelcome key={pending.id} workspace={pending} invitedBy={setup?.kind === 'join' ? setup.invitedBy : undefined} account={decided.account} onEnd={end} />
            : null}
  </>
}
