'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CircleAlert, CreditCard, Loader2, WalletCards } from 'lucide-react'
import { Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, Toggle, toast } from '@overlay/ui/primitives'
import type { WorkspaceBillingSummaryResponse, WorkspaceSummary } from '@overlay/workspace-contracts'
import { currentLegalAcceptancePayload } from '@/shared/legal/legal-documents'
import type { WorkspaceManagementClient } from '@/shared/workspaces/types'
import {
  FREE_PLAN_LIMIT_LABELS,
  PLAN_TIER_MIN_AMOUNT_CENTS,
  TOP_UP_MAX_AMOUNT_CENTS,
  TOP_UP_MIN_AMOUNT_CENTS,
  type PaidPlanTier,
} from '@/shared/billing/billing-pricing'
import { isWorkspaceTrial } from '@/shared/billing/execution-access'
import { formatBytes } from '@/shared/storage/storage-limits'
import { publicEnv } from '@/shared/env/public-env'
import { PREVIEW_ORIGIN_PATTERN } from '@/shared/web/preview-origin'
import { useLiveWorkspaceBilling } from '@/hooks/use-billing'
import { DollarAmountInput } from './DollarAmountInput'
import { WorkspaceAutoTopUpCard } from './WorkspaceAutoTopUpCard'
import { WorkspaceTrialCard } from './WorkspaceTrialCard'
import { PLAN_TIER_COPY, WorkspacePlanPicker } from './WorkspacePlanPicker'
import { WorkspaceUsagePanel } from './WorkspaceUsagePanel'
import { WorkspaceMemberSpendCard } from './WorkspaceMemberSpendCard'
import { navigateToExternalFlow } from '@/components/chrome/chrome-extension'
import { useSettingsNavigate, useSettingsParams } from '@/components/settings/settings-location-context'


/** PR previews (pr-<n>.preview.overlay.works) offer a card-free paid plan for testing; the server enforces it too. */
const IS_PR_PREVIEW = PREVIEW_ORIGIN_PATTERN.test(publicEnv.appUrl ?? '')

type BillingState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; summary: WorkspaceBillingSummaryResponse }

export function isPaidWorkspaceBilling(summary: WorkspaceBillingSummaryResponse): boolean {
  return summary.initialized && (
    summary.subscription.planKind === 'paid' || summary.credits.topUpBalance > 0
  )
}

export function WorkspaceBillingSection({
  client,
  workspace,
}: {
  client: WorkspaceManagementClient
  workspace: WorkspaceSummary
}) {
  const billing = useWorkspaceBilling(client, workspace)
  const { state } = billing

  if (state.status === 'loading') {
    return <div className="flex min-h-72 items-center justify-center text-sm text-(--muted)"><Loader2 size={16} className="mr-2 animate-spin" />Loading workspace billing…</div>
  }
  if (state.status === 'error') {
    return (
      <EmptyState
        className="min-h-72 px-6 py-12"
        icon={<CircleAlert size={28} />}
        title="Workspace billing is unavailable"
        description={state.message}
      />
    )
  }

  return <WorkspaceBillingLoaded client={client} workspaceId={workspace.id} summary={state.summary} billing={billing} />
}

type WorkspaceBilling = ReturnType<typeof useWorkspaceBilling>

const handledCheckoutKeys = new Set<string>()

function useWorkspaceBilling(client: WorkspaceManagementClient, workspace: WorkspaceSummary) {
  const navigate = useSettingsNavigate()
  const searchParams = useSettingsParams()
  // Live: a payment confirmed by the Stripe webhook, a top-up, a charge or a change by another admin shows at once.
  const live = useLiveWorkspaceBilling(workspace.id)
  const state = useMemo<BillingState>(() => (live === undefined ? { status: 'loading' }
    : live === null ? { status: 'error', message: 'You no longer have access to this workspace.' }
      : { status: 'ready', summary: live }), [live])
  const [busy, setBusy] = useState<string | null>(null)
  const [plan, setPlan] = useState<{ tier: PaidPlanTier; amountCents: number }>({ tier: 'personal', amountCents: PLAN_TIER_MIN_AMOUNT_CENTS.personal })
  const [topUpAmountCents, setTopUpAmountCents] = useState(800)
  // The plan starts at the current plan once it is known, then stays the person's choice.
  const [planSeeded, setPlanSeeded] = useState(false)
  if (live && !planSeeded) {
    setPlanSeeded(true)
    if (live.subscription.planKind === 'paid') {
      setPlan({ tier: live.subscription.planTier ?? 'personal', amountCents: Math.max(live.subscription.planAmountCents, PLAN_TIER_MIN_AMOUNT_CENTS.personal) })
    }
  }
  const [changePlanOpen, setChangePlanOpen] = useState(false)
  const [acceptedCheckoutTerms, setAcceptedCheckoutTerms] = useState(false)
  const [upgradeDialogOpen, setUpgradeDialogOpen] = useState(false)
  const handledUpgradeParamRef = useRef(false)

  useEffect(() => {
    if (searchParams?.get('upgrade') !== '1') {
      handledUpgradeParamRef.current = false
      return
    }
    if (state.status !== 'ready' || handledUpgradeParamRef.current) return
    handledUpgradeParamRef.current = true
    if (!isPaidWorkspaceBilling(state.summary) && state.summary.canManage) setUpgradeDialogOpen(true)
    const next = new URLSearchParams(searchParams)
    next.delete('upgrade')
    navigate(`/app/settings?${next.toString()}`)
  }, [navigate, searchParams, state])

  useEffect(() => {
    const sessionId = searchParams?.get('workspace_session_id')
    const kind = searchParams?.get('workspace_billing_success') === 'true'
      ? 'paid_plan'
      : searchParams?.get('workspace_topup_success') === 'true'
        ? 'budget_topup'
        : null
    if (!sessionId || !kind) return
    const checkoutKey = sessionId && kind ? `${kind}:${sessionId}` : null
    if (!checkoutKey || handledCheckoutKeys.has(checkoutKey)) return
    handledCheckoutKeys.add(checkoutKey)
    setBusy('verify')
    void client
      .verifyBillingCheckout(workspace.id, { kind, sessionId })
      .then((result) => {
        toast.success(kind === 'paid_plan' ? (result.amountCents > 0 ? 'Your plan is active.' : 'Your free trial has started.') : 'Workspace credits added.')
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : 'Checkout verification failed.'))
      .finally(() => {
        setBusy(null)
        navigate('/app/settings?section=workspace&workspace_tab=billing')
      })
  }, [client, navigate, searchParams, workspace.id])

  const run = async (key: string, operation: () => Promise<{ url: string | null } | WorkspaceBillingSummaryResponse>) => {
    setBusy(key)
    try {
      const result = await operation()
      if ('url' in result && result.url) {
        navigateToExternalFlow(result.url)
        return
      }
      toast.success('Billing settings updated.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Workspace billing action failed.')
    } finally {
      setBusy(null)
    }
  }

  return {
    state,
    busy,
    plan,
    setPlan,
    changePlanOpen,
    setChangePlanOpen,
    topUpAmountCents,
    setTopUpAmountCents,
    acceptedCheckoutTerms,
    setAcceptedCheckoutTerms,
    upgradeDialogOpen,
    setUpgradeDialogOpen,
    run,
  }
}

function WorkspaceBillingLoaded({
  client,
  workspaceId,
  summary,
  billing,
}: {
  client: WorkspaceManagementClient
  workspaceId: string
  summary: WorkspaceBillingSummaryResponse
  billing: WorkspaceBilling
}) {
  const { busy } = billing

  return (
    <div data-testid="workspace-billing" className="space-y-4 p-5">
      {summary.storage ? (
        <dl className="flex items-center justify-between gap-4 rounded-xl border border-(--border) px-4 py-3 text-sm">
          <div className="flex w-full items-center justify-between gap-4">
            <dt className="font-medium text-(--foreground)">Storage</dt>
            <dd className="text-(--muted)">{formatBytes(summary.storage.usedBytes)} of {formatBytes(summary.storage.limitBytes)}</dd>
            <dd className="text-(--muted-light)">Included</dd>
          </div>
        </dl>
      ) : null}
      {!isPaidWorkspaceBilling(summary) ? (
        <WalletSetupCard
          summary={summary}
          busy={busy}
          onUpgrade={() => billing.setUpgradeDialogOpen(true)}
          onPreviewTestPlan={IS_PR_PREVIEW && client.grantPreviewTestPlan
            ? () => void billing.run('preview-plan', async () => {
              await client.grantPreviewTestPlan!(workspaceId)
              return summary
            })
            : undefined}
        />
      ) : (
        <WalletOverview client={client} workspaceId={workspaceId} summary={summary} billing={billing} />
      )}
      <WorkspaceUpgradeDialog
        open={billing.upgradeDialogOpen}
        onOpenChange={billing.setUpgradeDialogOpen}
        client={client}
        workspaceId={workspaceId}
        summary={summary}
        billing={billing}
      />
    </div>
  )
}

function WalletSetupCard({
  summary,
  busy,
  onUpgrade,
  onPreviewTestPlan,
}: {
  summary: WorkspaceBillingSummaryResponse
  busy: string | null
  onUpgrade: () => void
  onPreviewTestPlan?: () => void
}) {
  return (
    <div className="rounded-xl border border-(--border) p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium text-(--foreground)">Free</p>
          <p className="mt-1 max-w-xl text-xs leading-5 text-(--muted)">
            Overlay Desktop with your own models, {FREE_PLAN_LIMIT_LABELS.storage} of storage, {FREE_PLAN_LIMIT_LABELS.memories} memories and {FREE_PLAN_LIMIT_LABELS.syncedThreads} synced threads. Personal adds hosted models and Overlay Cloud from $8 a month. Teams adds your team and a shared workspace from $50.
          </p>
        </div>
        {summary.canManage ? (
          <div className="flex shrink-0 gap-2">
            {onPreviewTestPlan ? <Button size="sm" variant="secondary" disabled={busy !== null} onClick={onPreviewTestPlan}>{busy === 'preview-plan' ? <Loader2 size={13} className="animate-spin" /> : null}Make paid for testing</Button> : null}
            <Button size="sm" disabled={busy !== null} onClick={onUpgrade}><WalletCards size={13} />Choose a plan</Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function WorkspaceUpgradeDialog({
  open,
  onOpenChange,
  client,
  workspaceId,
  summary,
  billing,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  client: WorkspaceManagementClient
  workspaceId: string
  summary: WorkspaceBillingSummaryResponse
  billing: WorkspaceBilling
}) {
  const [checkoutBusy, setCheckoutBusy] = useState(false)

  const continueToPayment = async () => {
    if (!billing.acceptedCheckoutTerms || checkoutBusy) return
    setCheckoutBusy(true)
    try {
      if (!summary.initialized) await client.initializeBilling(workspaceId)
      const { url } = await client.createBillingCheckout(workspaceId, {
        planTier: billing.plan.tier,
        planAmountCents: billing.plan.amountCents,
        topUpAmountCents: billing.topUpAmountCents,
        autoTopUpEnabled: false,
        ...currentLegalAcceptancePayload(),
      })
      if (!url) throw new Error('Could not start workspace checkout.')
      navigateToExternalFlow(url)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not start workspace checkout.')
    } finally {
      setCheckoutBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (!checkoutBusy) onOpenChange(nextOpen)
    }}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Choose a plan</DialogTitle>
        </DialogHeader>
        <DialogDescription>Your monthly amount becomes usage credit. Change it or cancel any time.</DialogDescription>
        <WorkspacePlanPicker tier={billing.plan.tier} amountCents={billing.plan.amountCents} disabled={checkoutBusy} onChange={billing.setPlan} />
        <div className="flex items-start gap-2 text-xs leading-5 text-(--muted)">
          <Checkbox
            checked={billing.acceptedCheckoutTerms}
            onCheckedChange={(checked) => billing.setAcceptedCheckoutTerms(checked === true)}
            aria-label="I agree to the Terms, Privacy Policy, and billing terms."
          />
          <span>
            I agree to the <a className="underline" href="/terms">Terms</a>, <a className="underline" href="/privacy">Privacy Policy</a>, and <a className="underline" href="/refunds">billing terms</a>.
          </span>
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={checkoutBusy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={!billing.acceptedCheckoutTerms || checkoutBusy} onClick={() => void continueToPayment()}>
            {checkoutBusy ? <Loader2 size={13} className="animate-spin" /> : null}
            Continue to payment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function WalletOverview({
  client,
  workspaceId,
  summary,
  billing,
}: {
  client: WorkspaceManagementClient
  workspaceId: string
  summary: WorkspaceBillingSummaryResponse
  billing: WorkspaceBilling
}) {
  const { busy, run } = billing
  // Top-ups and automatic top-ups wait for the plan's first payment.
  const trial = isWorkspaceTrial(summary.subscription)
  // A plan bought on iPhone is billed by Apple: it is changed or canceled there, and top-ups wait for the web plan.
  const appStore = summary.subscription.billedBy === 'app_store'
  const checkoutAvailable = summary.canTopUp && !trial && !appStore

  return (
    <>
      <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
        <WalletCreditsCard summary={summary} />
        {trial ? <WorkspaceTrialCard client={client} workspaceId={workspaceId} summary={summary} /> : <WalletSubscriptionCard summary={summary} />}
      </div>

      {summary.usage ? <WorkspaceUsagePanel usage={summary.usage} /> : null}

      {summary.canManage ? <WorkspaceMemberSpendCard client={client} workspaceId={workspaceId} /> : null}

      {summary.autoTopUp && !trial && !appStore ? (
        <WorkspaceAutoTopUpCard
          key={`${summary.autoTopUp.enabled}:${summary.autoTopUp.amountCents}:${summary.autoTopUp.monthlyLimitCents}`}
          autoTopUp={summary.autoTopUp}
          canManage={summary.canManage}
          periodEnd={summary.subscription.currentPeriodEnd}
          busy={busy === 'auto-top-up'}
          onSave={(input) => void run('auto-top-up', () => client.updateBillingAutoTopUp(workspaceId, input))}
        />
      ) : null}

      {checkoutAvailable ? <CheckoutActions client={client} workspaceId={workspaceId} summary={summary} billing={billing} /> : null}
      {summary.canManage && !trial && !appStore ? <WorkspaceChangePlanDialog client={client} workspaceId={workspaceId} summary={summary} billing={billing} /> : null}

      {appStore ? null : summary.canManage ? (
        <div className="flex justify-end"><Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void run('portal', () => client.createBillingPortal(workspaceId))}>Manage billing</Button></div>
      ) : <p className="text-xs text-(--muted)">{summary.canTopUp ? 'Only workspace owners and admins can change the subscription.' : 'Only workspace owners and admins can add credits or change the subscription.'}</p>}

    </>
  )
}

function WalletCreditsCard({ summary }: { summary: WorkspaceBillingSummaryResponse }) {
  const { total, used, allowance } = summary.credits
  const usedPercent = percentOf(used, total)
  // Top-ups extend the bar past the monthly allowance; the tick marks where the allowance ends.
  const allowanceEnd = allowance > 0 && allowance < total ? percentOf(allowance, total) : null
  return (
    <div className="rounded-xl border border-(--border) p-4">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-(--foreground)">Workspace credits</p>
          <p className="mt-1 text-xs text-(--muted)">{formatCredits(summary.credits.remaining)} remaining</p>
        </div>
        <span className="text-xs text-(--muted)">{usedPercent.toFixed(0)}% used</span>
      </div>
      <div className="relative mt-4">
        <div className="h-2 overflow-hidden rounded-full bg-(--surface-subtle)" aria-label={`${usedPercent.toFixed(0)}% of workspace credits used`}>
          <div className="h-full rounded-full bg-(--foreground) transition-[width]" style={{ width: `${usedPercent}%` }} />
        </div>
        {allowanceEnd === null ? null : (
          <div
            className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-(--muted-light) ring-2 ring-(--background)"
            style={{ left: `${allowanceEnd}%` }}
            title="Monthly allowance ends here; top-up credits follow"
          />
        )}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
        <div><dt className="text-(--muted-light)">Used this period</dt><dd className="mt-1 text-(--foreground)">{formatCredits(summary.credits.used)}</dd></div>
        <div><dt className="text-(--muted-light)">Top-up credits</dt><dd className="mt-1 text-(--foreground)">{formatCredits(summary.credits.topUpBalance)}</dd></div>
      </dl>
    </div>
  )
}

function WalletSubscriptionCard({ summary }: { summary: WorkspaceBillingSummaryResponse }) {
  const tier = summary.subscription.planTier ?? 'personal'
  return (
    <div className="rounded-xl border border-(--border) p-4">
      <p className="text-sm font-medium text-(--foreground)">{summary.subscription.planKind === 'paid' ? `${PLAN_TIER_COPY[tier].name} · $${summary.subscription.planAmountCents / 100}/month` : 'No plan'}</p>
      <p className="mt-1 text-xs leading-5 text-(--muted)">{summary.subscription.planKind === 'paid' ? PLAN_TIER_COPY[tier].description : 'Top-up credit only. Choose a plan for monthly credit.'}</p>
      {summary.subscription.billedBy === 'app_store' ? <p className="mt-2 text-xs leading-5 text-(--muted)">Bought on iPhone and billed by Apple. Change or cancel it on the iPhone in Settings, under your Apple Account’s Subscriptions.</p> : null}
      {summary.subscription.status ? <span className="mt-3 inline-flex rounded-full bg-(--surface-subtle) px-2 py-1 text-[10px] font-medium capitalize text-(--muted)">{summary.subscription.status}</span> : null}
    </div>
  )
}

function CheckoutActions({
  client,
  workspaceId,
  summary,
  billing,
}: {
  client: WorkspaceManagementClient
  workspaceId: string
  summary: WorkspaceBillingSummaryResponse
  billing: WorkspaceBilling
}) {
  const {
    busy,
    topUpAmountCents,
    setTopUpAmountCents,
    acceptedCheckoutTerms,
    setAcceptedCheckoutTerms,
    run,
  } = billing
  const hasPlan = summary.subscription.planKind === 'paid' && summary.subscription.status !== 'canceled'

  return (
    <>
      <div className="grid gap-3 lg:grid-cols-2">
        {summary.canManage && hasPlan ? <BillingActionCard title="Plan" description="Move between Personal and Teams or change the monthly amount. The difference is charged or credited right away.">
          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => billing.setChangePlanOpen(true)}><CreditCard size={13} />Change plan</Button>
        </BillingActionCard> : null}
        {summary.canManage && !hasPlan ? <BillingActionCard title="Plan" description="Personal from $8 a month, Teams from $50. The amount becomes the workspace’s credit each month.">
          <Button size="sm" disabled={busy !== null} onClick={() => billing.setUpgradeDialogOpen(true)}><CreditCard size={13} />Choose a plan</Button>
        </BillingActionCard> : null}
        <BillingActionCard title="One-time top-up" description="Add credits to this workspace now. Like the monthly credit, it does not carry over to next month.">
          <DollarAmountInput label="Workspace top-up" valueCents={topUpAmountCents} minCents={TOP_UP_MIN_AMOUNT_CENTS} maxCents={TOP_UP_MAX_AMOUNT_CENTS} suffix="credit" onChange={setTopUpAmountCents} />
          <Button size="sm" variant="ghost" disabled={busy !== null || !acceptedCheckoutTerms} onClick={() => void run('topup', () => client.createBillingTopUp(workspaceId, { amountCents: topUpAmountCents, ...currentLegalAcceptancePayload() }))}>{busy === 'topup' ? <Loader2 size={13} className="animate-spin" /> : null}Add credits</Button>
        </BillingActionCard>
      </div>

      <div className="flex items-start gap-3 text-xs leading-5 text-(--muted)"><Toggle checked={acceptedCheckoutTerms} onCheckedChange={setAcceptedCheckoutTerms} aria-label="Agree to the Terms of Service, Privacy Policy, and billing terms" /><span>I agree to the current <a className="underline" href="/terms">Terms of Service</a>, <a className="underline" href="/privacy">Privacy Policy</a>, and <a className="underline" href="/refunds">billing and cancellation terms</a>.</span></div>
    </>
  )
}

function WorkspaceChangePlanDialog({
  client,
  workspaceId,
  summary,
  billing,
}: {
  client: WorkspaceManagementClient
  workspaceId: string
  summary: WorkspaceBillingSummaryResponse
  billing: WorkspaceBilling
}) {
  const current = { tier: summary.subscription.planTier ?? 'personal', amountCents: summary.subscription.planAmountCents }
  const unchanged = billing.plan.tier === current.tier && billing.plan.amountCents === current.amountCents
  const saving = billing.busy === 'change-plan'
  const onOpenChange = (open: boolean) => {
    if (!saving) billing.setChangePlanOpen(open)
  }
  const save = () => billing.run('change-plan', async () => {
    const next = await client.changeBillingPlan(workspaceId, { planTier: billing.plan.tier, planAmountCents: billing.plan.amountCents })
    billing.setChangePlanOpen(false)
    return next
  })
  return (
    <Dialog open={billing.changePlanOpen} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Change plan</DialogTitle>
        </DialogHeader>
        <DialogDescription>
          You’re on {PLAN_TIER_COPY[current.tier].name} at ${current.amountCents / 100} a month. We charge the difference for the rest of this period now, or credit it to your next invoice, and the new monthly credit starts with your next billing period.
        </DialogDescription>
        <WorkspacePlanPicker tier={billing.plan.tier} amountCents={billing.plan.amountCents} disabled={saving} onChange={billing.setPlan} />
        <DialogFooter>
          <Button variant="ghost" disabled={saving} onClick={() => billing.setChangePlanOpen(false)}>Cancel</Button>
          <Button disabled={saving || unchanged} onClick={() => void save()}>
            {saving ? <Loader2 size={13} className="animate-spin" /> : null}
            Change plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function BillingActionCard({ children, description, title }: { children: ReactNode; description: string; title: string }) {
  return <div className="rounded-xl border border-(--border) p-4"><p className="text-sm font-medium text-(--foreground)">{title}</p><p className="mt-1 min-h-10 text-xs leading-5 text-(--muted)">{description}</p><div className="mt-4 flex items-center gap-2">{children}</div></div>
}

function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0
}

const CREDITS_FORMATTER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

function formatCredits(value: number): string {
  return `${CREDITS_FORMATTER.format(value)} credits`
}
