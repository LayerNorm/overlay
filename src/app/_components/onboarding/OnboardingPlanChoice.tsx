'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Check, Download } from 'lucide-react'
import { Button, Checkbox, DialogFrame } from '@overlay/ui/primitives'
import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { currentLegalAcceptancePayload, LEGAL_DOCUMENTS } from '@/shared/legal/legal-documents'
import { DESKTOP_DOWNLOAD_PATH } from '@/shared/web/latest-release'
import { isWorkspaceTrial } from '@/shared/billing/execution-access'
import { useLiveWorkTask, useLiveWorkThread } from '@/features/work/lib/use-live-work'
import { navigateToOnboardingCheckout } from './checkout-navigation'
import { trackOnboarding } from './onboarding-analytics'
import { planChoiceReason, type PlanChoiceReason, type PlanChoiceSeen } from './plan-choice'

const FREE = ['Private threads on your Mac', 'Your own model API keys', 'Memory, notes, tasks and files up to 100 MB']
const USAGE = ['$8 of usage credit every month', 'Overlay’s models, or your own subscriptions and keys', 'Synced threads, cloud computers and automations', 'Connected apps, Slack and your team']

/** Free or paid: shown when a trial's first task is done and when the trial ends (`planChoiceReason`). */
export function OnboardingPlanChoice({ open, workspaceId, summary, reason, onClose }: {
  open: boolean
  workspaceId: string
  summary: WorkspaceBillingSummaryResponse
  reason: PlanChoiceReason
  onClose(): void
}) {
  const router = useRouter()
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (open) trackOnboarding('onboarding_plan_shown', { reason }) }, [open, reason])
  const chooseFree = () => {
    trackOnboarding('onboarding_plan_chosen', { plan: 'free', reason })
    window.open(DESKTOP_DOWNLOAD_PATH, '_blank', 'noopener')
    onClose()
  }
  const choosePaid = async () => {
    if (busy || (summary.canManage && !accepted)) return
    trackOnboarding('onboarding_plan_chosen', { plan: 'usage', reason })
    if (!summary.canManage) { onClose(); router.push(`/app/w/${encodeURIComponent(workspaceId)}/settings?section=workspace&workspace_tab=billing`); return }
    setBusy(true); setError(null)
    try {
      if (!summary.initialized) await overlayAppClient.workspaces.initializeBilling(workspaceId)
      const { url } = await overlayAppClient.workspaces.createBillingCheckout(workspaceId, {
        planAmountCents: 800, topUpAmountCents: 800, autoTopUpEnabled: false, ...currentLegalAcceptancePayload(),
      })
      if (!url) throw new Error('Checkout could not be opened. Please try again.')
      navigateToOnboardingCheckout(url)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Checkout could not be opened. Please try again.')
      setBusy(false)
    }
  }
  return (
    <DialogFrame open={open} onOpenChange={(next) => { if (!next) onClose() }} className="max-h-[calc(100dvh-2rem)] w-[min(600px,92vw)] overflow-y-auto"
      title={reason === 'first_task' ? 'Your first task is done' : 'Your free trial has ended'}
      description={reason === 'first_task' ? 'Keep Overlay working for you. Choose how you want to run it.' : 'Choose how you want to run Overlay from here.'}>
      <div className="grid gap-3 sm:grid-cols-2">
        <section className="flex flex-col rounded-xl border border-(--border) p-4">
          <p className="text-sm font-medium">Free</p>
          <p className="mt-1"><strong className="text-2xl font-semibold">$0</strong></p>
          <ul className="mt-3 flex-1 space-y-1.5 text-[13px] text-muted-foreground">{FREE.map((item) => <li key={item} className="flex gap-2"><Check size={14} className="mt-0.5 shrink-0" />{item}</li>)}</ul>
          <Button className="mt-4" variant="secondary" size="sm" onClick={chooseFree}><Download size={14} />Download for Mac</Button>
        </section>
        <section className="flex flex-col rounded-xl border border-(--foreground)/30 p-4">
          <p className="text-sm font-medium">Overlay</p>
          <p className="mt-1"><strong className="text-2xl font-semibold">$8</strong><span className="text-sm text-muted-foreground"> / month</span></p>
          <ul className="mt-3 flex-1 space-y-1.5 text-[13px] text-muted-foreground">{USAGE.map((item) => <li key={item} className="flex gap-2"><Check size={14} className="mt-0.5 shrink-0" />{item}</li>)}</ul>
          <Button className="mt-4" variant="primary" size="sm" disabled={busy || (summary.canManage && !accepted)} onClick={() => void choosePaid()}>{summary.canManage ? 'Subscribe' : 'See billing'}<ArrowRight size={14} /></Button>
        </section>
      </div>
      {error ? <p role="alert" className="mt-3 text-xs text-destructive">{error}</p> : null}
      {summary.canManage ? <label className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
        <Checkbox checked={accepted} disabled={busy} onCheckedChange={(value) => setAccepted(value === true)} aria-label="Accept terms and privacy policy" />
        <span>I agree to the <a className="underline" href={LEGAL_DOCUMENTS.terms.href} target="_blank" rel="noreferrer">Terms of Service</a> and <a className="underline" href={LEGAL_DOCUMENTS.privacy.href} target="_blank" rel="noreferrer">Privacy Policy</a>. Renews monthly. Cancel in billing settings.</span>
      </label> : <p className="mt-3 text-xs text-muted-foreground">Only workspace owners and admins can subscribe.</p>}
    </DialogFrame>
  )
}

const SEEN_KEY = (workspaceId: string) => `overlay:onboarding-plan-seen:${workspaceId}`

function readSeen(workspaceId: string): PlanChoiceSeen {
  try {
    const raw = JSON.parse(window.localStorage.getItem(SEEN_KEY(workspaceId)) ?? '{}') as Record<string, unknown>
    return { firstTask: raw.firstTask === true, trialEnded: raw.trialEnded === true }
  } catch { return { firstTask: false, trialEnded: false } }
}

/** Watches the onboarding task and the workspace's trial, and shows the plan choice once for each reason. */
export function OnboardingPlanGate({ workspaceId, taskId, summary }: {
  workspaceId: string
  taskId: string
  summary: WorkspaceBillingSummaryResponse | null | undefined
}) {
  const [seen, setSeen] = useState(() => readSeen(workspaceId))
  // An agent's reply finishes its turn but leaves the task's status alone, so both count.
  const task = useLiveWorkTask(taskId)
  const thread = useLiveWorkThread(taskId, true)
  const taskFinished = (thread?.visible === true && thread.state === 'finished') || task?.status === 'review' || task?.status === 'done'
  const endsAt = summary && isWorkspaceTrial(summary.subscription) ? summary.subscription.currentPeriodEnd : undefined
  const [expiredAt, setExpiredAt] = useState<number | null>(null)
  useEffect(() => {
    if (endsAt === undefined) return
    const timer = window.setTimeout(() => setExpiredAt(endsAt), Math.max(0, endsAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [endsAt])
  const reason = planChoiceReason({ taskFinished, summary, seen, expired: endsAt !== undefined && expiredAt === endsAt })
  useEffect(() => { if (reason === 'first_task') trackOnboarding('onboarding_task_completed', {}) }, [reason])
  if (!reason || !summary) return null
  const close = () => {
    const next = { ...seen, [reason === 'first_task' ? 'firstTask' : 'trialEnded']: true }
    try { window.localStorage.setItem(SEEN_KEY(workspaceId), JSON.stringify(next)) } catch { /* Storage is optional. */ }
    setSeen(next)
  }
  return <OnboardingPlanChoice open workspaceId={workspaceId} summary={summary} reason={reason} onClose={close} />
}
