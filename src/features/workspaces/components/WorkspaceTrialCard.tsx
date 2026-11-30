'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, toast } from '@overlay/ui/primitives'
import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import type { WorkspaceManagementClient } from '@/shared/workspaces/types'
import { TRIAL_CREDIT_LABEL, trialStatus } from '@/shared/billing/trial-copy'

const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** A running trial: when it ends, what happens then, and starting the plan before that. */
export function WorkspaceTrialCard({ client, workspaceId, summary }: {
  client: WorkspaceManagementClient
  workspaceId: string
  summary: WorkspaceBillingSummaryResponse
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const running = summary.trial?.running
  const price = `$${summary.subscription.planAmountCents / 100}`
  const state = summary.executionAccess?.state
  const canStart = summary.canManage && running && !running.canceled && running.endsAt > now && state !== 'payment_pending'
  const start = async () => {
    setBusy(true)
    try {
      const { charged } = await client.startPlanNow(workspaceId)
      setOpen(false)
      toast.success(charged ? 'Payment received. Your plan is starting.' : 'Your trial has already ended. We’re confirming your payment.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Your plan couldn’t be started. Check billing before trying again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="rounded-xl border border-(--border) p-4">
      <p className="text-sm font-medium text-(--foreground)">Free trial</p>
      <p className="mt-1 text-xs leading-5 text-(--muted)">
        {state === 'payment_pending' || !running ? 'Checking your card. Your trial will start in a moment.'
          : trialStatus({ running, planAmountCents: summary.subscription.planAmountCents, now, formatDate: (time) => DATE.format(time) })}
        {state === 'budget_exhausted' ? ` You’ve used the trial’s ${TRIAL_CREDIT_LABEL}.${canStart ? ' To keep working before it ends, start your plan now.' : ''}` : ''}
      </p>
      {canStart ? <Button className="mt-3" size="sm" variant={state === 'budget_exhausted' ? 'primary' : 'secondary'} onClick={() => setOpen(true)}>Start plan now</Button> : null}
      <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next) }}>
        <DialogContent showCloseButton={false}>
          <DialogHeader><DialogTitle>Start your plan now?</DialogTitle></DialogHeader>
          <DialogDescription>We’ll charge your card {price} today, then {price} a month until you cancel. Your trial will end, and {price} of usage credit will replace what’s left of it.</DialogDescription>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Keep trial</Button>
            <Button disabled={busy} onClick={() => void start()}>{busy ? <Loader2 size={13} className="animate-spin" /> : null}Pay {price} now</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
