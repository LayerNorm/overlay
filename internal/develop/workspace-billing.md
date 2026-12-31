# Workspace billing internals

Maintainer notes for workspace billing: billing accounts, the 2% check, direct charges and the retired holds. Moved from the public API guide on 2026-10-22; the public guide is `docs/developer/api/guides/billing.mdx`.

Billing state comes from Stripe webhook processing and Convex-backed entitlement state.

Core web API routes:

```http
GET /api/v1/subscription
GET /api/v1/subscription/settings
POST /api/v1/subscription/settings
```

Checkout, portal, top-up, and webhook endpoints also exist under non-`/api/v1` app routes. They are web-app routes rather than part of the generated public `/api/v1` reference.

For local webhook testing:

```bash
stripe listen --forward-to <selected dev Convex site URL>/stripe/webhook
```

When billing is disabled, pair `billing.provider="none"` with `capabilities.billing=false`.

## Billing accounts

Payment ownership is modeled by a billing account with an explicit `markup_25_v1` pricing version. Every workspace that adds a plan gets a workspace billing account (its Stripe subscription, balance and history). Each person also has a personal billing account, which never holds credit: an account is never free or paid, so it only records free usage and storage. Account-plan endpoints (`/api/checkout`, `/api/checkout/verify`, `/api/topups/checkout`, `/api/topups/verify`, `/api/portal`, and `POST /api/subscription/settings`) answer `410 account_plans_retired`.

## Billing in the browser

The browser reads billing live from Convex, never over HTTP:

- `billing/browse:workspaceSummary({ workspaceId })` feeds Workspace → Billing and the onboarding payment step. Any active member can read it.
- `billing/browse:entitlements({ workspaceId })` feeds the chat composer gates, model pickers, agent editors and sidebar meters.

Both are built by the same shared code the routes use: `src/shared/billing/workspace-billing-summary.ts` and `src/shared/billing/app-subscription.ts`. The live views and `GET /api/v1/workspaces/[id]/billing` and `/api/v1/subscription` therefore cannot disagree.

**Rules the queries enforce:**
- Owners and admins manage. Members may top up only when `usageTopUpBy` is `members`.
- Provider customer, subscription and payment IDs never leave Convex.
- `entitlements` is null when billing is off on the deployment; the app then uses the entitlements it booted with.

**What this replaced:**
- The sidebar's 60-second poll.
- The refetch after every chat turn. `loadSubscription` now returns the live snapshot and makes no request.
- The onboarding step's 3-second poll after checkout. It now verifies the session once (again on **Check payment**), and the webhook-confirmed payment arrives live.

**Refused messages.** A message for an agent is checked before it is sent, not after.
- `acceptAgentMessage` (`src/server/agents/start-agent-turns.ts`) finds the agents a message asks for and checks the plan and balance before anything is saved. A refusal is a `402` with the reason, a `code` and `recovery`. The API's retry cache doesn't keep it, so the same request works once billing is fixed.
- A thread with one agent replaces the message box with the reason and a billing button (`useBillingBlock`), from the live balance. In rooms with people the box stays, because messages between people need no plan.
- If the server refuses a message anyway, web and iPhone take it back out of the thread, put the text back in the box and say why.
- Outside agents (`mcp`) run on their own machines and need no plan.

**Refused agent turns.** Turns nobody just typed (Slack, automations, assignments) are still checked as they start. When that refuses one for billing, the failed reply names the problem and who can fix it.
- Sources: `WorkspaceExecutionError` with its `state` and `recovery`, or Convex's bare `workspace_execution_required`.
- The reply text comes from `agentStartFailureMessage` in `src/server/app-api/v1/conversations/message/agent-start-failure.ts`.
- `agentStartFailureReason` stores a short reason as a `data-native-agent-error` part. That replaces the generic "No failure reason is available" line.

Checkout, top-ups, the portal, verification and automatic top-ups still run on the server, because they call Stripe. The summary's itemized usage and Spend per person add up daily totals (`usageDays`: one row per account, UTC day, person, resource and model, kept by `insertUsageOperation` in `convex/billing/usageTotals.ts`, the only writer of `usageOperations`) and read individual charges only for the partial day a period starts on. Summing every charge outgrew a query's read limit and timed out on first load. `usageSourceDays` keeps the same kind of daily total per agent and automation (`billing/usageSources:list`, owners and admins only, shown on the phone's Workspace → Usage). A tool or computer charge names its agent or automation itself; a model charge passes `harnessRunId`, and Convex looks up what ran that turn. Plain chats have no row, and someone's personal agent or automation is counted without its name. Only the Billing tab and onboarding subscribe to it; the frequent consumers use the light `entitlements` query.

## Workspace execution foundation

Hosted execution requires a workspace wallet with an active account, a paid subscription in its current verified period, and available funds. A missing wallet or unpaid account never falls back to a member's personal payer or free inference. Workspace setup, manual drafts, history, and export remain available before payment. Billing-disabled self-hosted deployments explicitly bypass paid admission and may retain personal bookkeeping. A workspace whose paid wallet is suspended or mismatched fails closed. When a paid request cannot resolve a payer, `billingPayerErrorResponse` (`src/server/billing/billing-payer-error-response.ts`) answers `402 workspace_billing_required` (with `reason` set to the resolver code) for a missing wallet or inactive account, and `403 workspace_wallet_forbidden` for a member who may not spend it. The BFF wrapper applies it to any route that lets the error escape; routes with their own catch-all (such as transcription) call it first, so a workspace without billing never surfaces as a 500. Every hosted-cost entry point supplies its resource workspace. Shared human actions use a `member` subject, while agents, automations, knowledge indexing, and API keys use a stable `programmatic` subject.

Workspace owners and admins use the authenticated `/api/v1/workspaces/:workspaceId/billing` API family to initialize a wallet, read credit usage, and open Stripe subscription, top-up, portal, or checkout-verification flows. Overlay creates one Stripe customer per workspace billing account. Stripe metadata binds payments to the account and workspace; the initiating admin is an audit actor, not the payment owner. Duplicate webhook deliveries are idempotent and older subscription events cannot overwrite newer account state.

Checkout success/cancel and portal return URLs carry the initiating workspace in
`/app/w/<workspaceId>/settings`. The return must select that workspace before
verification, even if another tab changed the active-workspace cookie during payment.

The Billing settings tab shows the month's credit and top-up balance, the itemized usage for the period (one line per resource; Data and APIs runs from Monid have their own line, and older day rows saved under Models with a `monid/` model are counted there when read), and what happens at $0: a hard stop by default, or automatic top-ups up to a monthly limit an owner or admin sets. Unused credit, including top-ups, does not carry over at renewal. Members have a read-only view.

Billing settings presents uninitialized and initialized-but-unpaid workspaces as Free. Upgrade opens a dialog for the monthly amount and legal acceptance; Continue to payment initializes the wallet if needed, then starts Stripe checkout. The paid billing overview appears only after the workspace has a paid subscription or a top-up balance. Once a workspace has an active plan, **Change plan** opens the Stripe billing portal; the server refuses a new subscription checkout (409) until the plan is canceled, because the webhook keeps the account's existing subscription and a second one would charge monthly without being applied.

Remaining budget is the unused allowance plus the top-up balance, minus legacy holds: `max(0, included − allowanceUsed) + topUpBalance − reserved`. Charges come out of the allowance first and then out of `topUpBalance`, while `used` grows by the full charge, so `used` must never be subtracted from `topUpBalance` again. The total is the allowance plus every top-up dollar of the period (`included + topUpBalance + (used − allowanceUsed)`), so the 2% stop line scales with what was bought. The Billing tab's credit bar uses the same total (`credits.total`, with `credits.allowance` marked as a tick), so it moves when top-ups are spent.

The workspace balance is the only automatic spending limit, plus an optional fixed-period subject limit an admin sets. Subjects are either `member` for human-attributed spend or `programmatic` for shared agents, automations, and service callers. Wallet creation grants no credits; funding remains an explicit later operation.

**Spend per person.** Workspace → Billing shows owners and admins what each member spent this billing period, live (`billing/memberSpend:members`, summed from the daily totals by the person who started each charge, so their automations and agents count too), and lets them set a cap per person (`POST /api/v1/workspaces/:workspaceId/billing/member-caps`). A cap is a `member` spend limit. Every charge counts against the person's cap and, when a program pays, the program's limit as well (`spendSubjectsFor`, `chargeSpendLimits` in `convex/lib/spendLimitCharges.ts`; machine time through `chargeSandboxSpendLimits`); every check before a paid call reads both (`ensureProviderBudgetNotLow`, `providerBudgetGate`, and the Harness model boundary through `spendLimitRefusal` in `assertWorkspaceBudgetNotLow`). Limits renew every period of their own length (`src/shared/billing/spend-limit-period.ts`): outside the stored period nothing counts as used, and the next charge rolls the period forward. A new cap starts with what the person already spent this period.

**Check before, charge after.** Model calls, tools, media, transcription, connected agents, automations, embeddings and memory work never estimate, reserve or hold what a call will cost:

- Before a paid call, `ensureProviderBudgetNotLow` (`src/server/billing/billing-runtime.ts`) reads the real balance. Under 2% left, it tries one automatic top-up to the 2% line (`workspaceBudgetStopLineCents`) and refuses with `402 insufficient_budget` only if the workspace is still under 2%. It also refuses when the subject's spend limit is used up. Convex background work (embeddings, memory extraction, memory profiles) uses `billing/providerBudget:providerBudgetGate`, which applies the same check without a top-up.
- After a successful call, the actual cost (provider receipt, or catalog price times reported usage, or a known per-item price for media) is charged directly with `recordBatch`, keyed by a unique operation id. The charge is capped at what the balance holds, and it counts against the subject's spend limit (`programmaticSubjectId` selects a program's limit). A failed call charges nothing.
- `recordBatch` returns `budgetLow`. The Notebook assistant is an ordinary personal chat turn, so it follows the chat Harness billing above.

Explicit BYO inference still requires a workspace that is not under 2%, and charges no Overlay model usage. Computers and managed sandboxes follow the same rule: they start only with at least 2% left (after a top-up), hold nothing, are charged observed usage by the lease meter, and stop when a charge leaves the workspace under 2% or uses up a spend limit (see `billing-holds-and-machine-metering.md`).

The launch coverage gate lives in `src/server/billing/billable-feature-coverage.ts`. Shared conversations/agents, embeddings/search, browser/sandbox, hosted media/transcription, and automation/API provider calls are metered. Each automation run is also charged a flat 20 Workflow Steps at Vercel's rate ($2.50 per 100,000 steps) with the configured usage markup, after the run. Functions, integrations, and MCP tools have no per-turn step limit: the workspace budget stops the work. An MCP tool result is shortened only past 400,000 characters, and agent runs keep large results as private artifacts the agent can page. File ingestion is bounded by an abuse rate limit (500 requests per hour per user, 1,000 per IP) and the per-person storage cap: 1 GB on Free (`FREE_PLAN_STORAGE_BYTES`) and 10 GB for every $8 of the plan of the workspace the person is working in (`getStorageLimitBytes`, `getStorageLimitForUser` in `convex/files/lib/storageQuota.ts`). Free also stops at 500 memories per workspace and 100 synced threads per person (`api-source-of-truth.md`, `private-threads.md`). Keep `bun run check:owner-funded-boundary` and the coverage test passing for every hosted-cost entry point.

The workspace billing contract runs against Convex:

```bash
bun run test:workspace-billing-contract:convex
```

The contract covers removed-member payer denial. The 2% check, direct charges, spend limits and the hold release are covered by unit and Convex tests (`billing-runtime.test.ts`, `provider-budget-check.test.ts`, `convex/retireHolds.convex.test.ts`). The Stripe webhook suite separately proves duplicate event no-ops and stale-event ordering.

## Plan tiers

Overlay has four plans (`internal/plans/PRICING_TIERS_PLAN.md`):

- **Free:** Overlay Desktop with the person's own models, 1 GB of storage, 500 memories and 100 synced threads. Personal scope only. No cloud agent threads: `startAgentTurn` refuses them (`workspace_execution_required`) and choosing Cloud opens the plans (`convex/agents/threadMoves.ts`, `cloudThreadsAllowed`).
- **Personal:** from $8 a month, in whole dollars up to $500. The amount is the workspace's monthly credit. Personal scope only, one person.
- **Teams:** from $50 a month. Adds members and the workspace scope (channels, workspace agents, shared threads and connections). No seat fee.
- **Enterprise:** self-hosted with a forward-deployed engineer, sold by talking to the founder. Billing is off there, so the tier is `unlimited`.

There is one Stripe price ($1 × quantity). The tier is the subscription's `overlayPlanTier` metadata and the subscription row's `planTier`. A plan without a tier (started before tiers) is Personal, and Teams under $50 counts as Personal (`effectivePaidPlanTier`). `convex/billing/planTier.ts` (`workspacePlanTierFor`, `requireTeamsPlan`) is the one place that decides; a canceled plan is Free, and a past-due plan keeps its tier because execution access already stops work. Teams-only actions are refused on the server, never only hidden. The one exception is an owner connecting the workspace's AI and apps while setting it up (`workspace-and-personal.md`, Connecting while setting up).

A Free workspace shows its owners and admins an arrow at the bottom of the sidebar (`UpgradeArrow`) that opens the plans. Paid workspaces, members and workspaces still being set up never see it.

Plans change in Overlay, not the Stripe portal: **Change plan** (`billing/plan`) updates the subscription's quantity and metadata, so the tier and amount can't drift. It uses `proration_behavior: always_invoice`: an upgrade is charged at once (that invoice has proration lines, so it never funds a period) and a downgrade becomes customer balance. Nothing stays pending, so the next renewal is a single plan line, and `paidInvoiceFunding` counts balance Stripe applied to it as paid. A subscription from before workspace billing has no `billingAccountId` in its metadata; Change plan adds it. The portal only cancels and updates the card; `scripts/db/stripe-variable-pricing-setup.ts` turns off its quantity changes.

### Coupons and gifted plans

Checkout accepts Stripe promotion codes, and there is no admin screen: create the coupon and its code in the Stripe dashboard. `paidInvoiceFunding` counts what the coupon took off as covered, so the plan starts with its full monthly credit and renews at the normal price unless it is canceled. A code that covers the whole month still asks for a card.

- **Use a fixed amount off, not a percentage.** The credit follows the plan amount, so a 100% code on a $500 plan gives away $500 of usage. To gift a month, use $8 off (Personal) or $50 off (Teams), in USD, for one use.
- **Set the duration to once** and limit redemptions. A repeating coupon gives the credit away again at each renewal.
- **Changing the plan during a gifted month charges for the new amount** for the rest of the month. It never turns the gift into customer balance.

## Plans bought on iPhone (Apple In-App Purchase)

App Review requires plans that unlock the iPhone app to be sold there with In-App Purchase (guideline 3.1.1), so the iPhone app sells fixed plans in the App Store subscription group "Overlay Workspace": `com.layernorm.overlay_mobile.personal.monthly` funds $8 of Personal credit and `…teams.monthly` funds $50 of Teams credit (`src/shared/billing/apple-plans.ts`). Apple sets the price people pay; it is higher than the web price to cover Apple's commission, and the credit is the same.

- **Which workspace:** the purchase carries an `appAccountToken`, a UUID derived from the billing account id, so Apple signs which workspace it was for. Nothing else from the phone is trusted.
- **How it is stored:** the same `subscriptions` row as Stripe, with `provider: 'apple'`, the subscription id `apple:<originalTransactionId>`, the customer id set to the account token, and each renewal funded once by `confirmBillingAccountPaidPeriod` with the invoice id `apple:<transactionId>`. Expiry, refund or revocation cancels the row; a later purchase with the same original transaction id brings it back (only Apple rows may, a canceled Stripe row never returns).
- **How it arrives:** the app posts the StoreKit 2 signed transaction to `billing/apple` right after purchase and on Restore, and App Store Server Notifications V2 reach `/api/webhooks/app-store` for renewals, plan changes, cancellations and refunds. Both verify the JWS chain against Apple Root CA G3 with online revocation checks, production first then sandbox, because App Review and TestFlight buy in the sandbox.
- **One plan per Apple Account:** Apple allows one subscription per group, so an Apple Account that already pays for one workspace can't fund another. The app checks this before anyone can buy (`apple_plan_elsewhere`) and offers Manage subscription instead.
- **One biller at a time:** a workspace with a live web plan can't buy on iPhone (409), and a workspace with a live Apple plan can't use web checkout, Change plan, the portal, top-ups or automatic top-ups (409). Web Billing says it is billed by Apple and changed or canceled on the iPhone.
- **App Store Connect:** the Notifications V2 URL for production and sandbox is `https://<production host>/api/webhooks/app-store`. The first subscription goes to review with an app version.

## Free trial (retired)

New trials are no longer offered: checkout never asks for one and the summary never offers one. The code below stays only while a trial that already started can still be running, and is deleted once none is. What follows describes how those trials work.

A workspace's first plan started with a 3-day free trial that needs a card and includes $1 of usage. It then becomes the monthly plan chosen at checkout ($8 in setup) unless someone cancels. The length and credit are in `src/shared/billing/execution-access.ts`; the wording is in `src/shared/billing/trial-copy.ts`. Show `trialTerms` beside every button that starts one.

- **Who gets one:** one per person, one per card and one per workspace that has never had a plan. Billing offers it when `billing/cardTrials:trialAvailableFor` allows it. Checkout is a trial only when the person accepted the trial's terms (`trial: true`). If the trial is no longer available, checkout answers 409 instead of charging today. The card is only known afterwards, so `claimInternal` checks everything again in one transaction. Prepaid cards are refused, and so is anything that isn't a card: only the payment method Stripe will charge is checked, never another saved card. Trial checkout turns Link off, because asking Stripe for cards alone still offers Link and bank payments. `billingTrialCards` keeps only a hash of Stripe's card fingerprint, with no link to a person, so it still works after an account is deleted.
- **What it is:** a Stripe subscription in its trial, so `planKind: 'paid'` and `status: 'trialing'` (`isWorkspaceTrial`). It has every paid feature but only the trial credit (`institutionalGrantMicros`, tracked by `trialGrantMicros`). Top-ups, automatic top-ups and promotion codes are off. Growth and admin metrics don't count it as paid.
- **How it starts:** Stripe's `trialing` status adds no credit. `billing/cardTrialsNode` reads the card from Stripe, then starts the trial or records `trialRefused` and cancels the subscription before it charges anything. The subscription webhook and the return from checkout both run it, and it is safe to repeat. If it fails, the webhook fails and Stripe sends it again. It cancels only refused trials and second subscriptions for a workspace, never a plan that has been paid for. Convex needs `STRIPE_SECRET_KEY`.
- **When the $1 is used first:** work stops (`budget_exhausted`) and nothing is charged. An owner or admin can confirm **Start plan now** (`billing/start-plan`), which ends the trial and charges the card. A declined card leaves the trial as it was. Stripe calls that invoice `subscription_update`, so `paidInvoiceFunding` accepts that reason; prorated plan changes still never fund a plan.
- **When it ends:** Stripe marks the plan active about an hour before taking the first payment. Until `invoice.paid` or `invoice.payment_failed`, the row stays `trialing` and any credit left still works. The paid invoice replaces the trial credit and its usage with the plan's full credit, whatever order Stripe's events arrive in. A failed payment makes the plan `past_due`, which stops work. A canceled trial ends without a charge.
- **Deleting and archiving:** see [Plans when people or workspaces go](#plans-when-people-or-workspaces-go). A trial checkout finished afterwards starts nothing and is canceled.
- **One plan at a time:** a new plan checkout expires the workspace's other open one. If someone still pays for a second subscription, checkout says it wasn't used and the webhook logs `REFUND NEEDED`; a person must refund and cancel it. When a new subscription replaces an ended one, the old plan's credit and the usage it covered are cleared, so the new plan starts with its full credit. Top-ups are kept.
- **What it can cost:** charges never exceed the credit, but calls check the balance first and are charged afterwards, as on paid plans, so Overlay pays any provider cost above it.
- **Before release:** in Stripe's live settings, check that customers can cancel in the billing portal and that trial reminder emails are on, with a link to cancel. Release the web app before Convex, as usual. Until Convex is updated, no trial is offered, and account deletion and workspace archiving fail without changing anything, so update Convex as soon as the web app is live.
- **Rollback:** once trials exist, keep the new schema fields and fix forward. Older code doesn't let trials run, doesn't fund plans that were started early, and can't read unfinished flow 4 setup sessions. To stop offering trials, make `trialAvailableFor` return false; running trials are unaffected.

## Plans when people or workspaces go

Stripe must never keep charging when nobody can open billing. Before a workspace is archived or an account deleted, `billing/planClosingNode:closeByServer` ends the plans that `billing/lib/closingPlans.ts` lists:

| What happens | Plans that end |
| --- | --- |
| A workspace is archived | Its plan or trial |
| Someone deletes their account | The plan or trial of every workspace where no other active owner or admin has an account, and of any archived workspace they managed. Also an unpaid trial they started, because it's on their card |

- **Shared workspaces keep their plans**, even if the deleted person's card pays for one. The delete dialog tells people to change the card or cancel first. Deleting an account takes it out of every workspace for good: its memberships are suspended, and its principals are archived and lose their user id. An old session can't undo that, even if it writes their `subscriptions` row again. Some sign-in providers keep the account; someone who returns with the same user id has no access to their old workspaces, and can be invited again. Accounts deleted before this still have memberships and are recognized only by that row being missing, so until they're cleaned up, they count in the next rule. The only manager left can't leave, be suspended or become a member.
- **Known gap:** until an old session expires, it can make a new workspace and open a checkout there. If the sign-in account is gone and someone pays, that plan has an owner who can't sign in, and nothing ends it. This needs someone to subscribe after deleting their account.
- **Stripe decides what can still charge.** It first expires the workspace's open plan and top-up checkouts, then cancels the saved subscription and any other live one marked with that billing account, including a second one the workspace never used. Customers can be shared, so nothing else on them is touched. For a shared trial, it ends only that trial, and only while its first payment isn't confirmed.
- **Plans end immediately, without a refund** (see the refund terms), and automatic top-ups turn off. If the latest invoice is open, it's voided first; that fails while its payment is in progress. Stripe's sandbox also confirmed that canceling stops a renewal's draft invoice being charged. An automatic top-up already being paid can still finish.
- **A checkout paid afterwards:** subscription webhooks check for a plan on an archived workspace or one with no active manager. They end it, log `REFUND REVIEW NEEDED` if it was paid for, and fail if Stripe does, so Stripe retries. A missing `subscriptions` row alone never triggers this. A canceled subscription's later events can't bring it back.
- **If Stripe can't confirm it, nothing is deleted or archived.** If an ended plan's customer or subscription is missing from Stripe, it's skipped. If a live plan's is missing, everything stops, because the wrong Stripe key looks the same; a person must check. Trying again is safe, but plans canceled before a failure stay canceled. Both final mutations check again for a live plan.
- **Plans left running before this:** after the Convex update, run `billing/planClosing:listAbandonedInternal`. Review every result, and check `certain: false` ones with the sign-in provider. A deleted person's row that has come back can hide a plan, so also check the managers of other live plans. With the owner's approval, end each one with `billing/planClosingNode:closeAccountInternal`, then review refunds. Keep customer details out of this repository.
- **Release:** web first, then Convex straight away. Until Convex is updated, deleting an account or archiving a workspace fails without changing anything.

## Release verification

Workspace billing is always on; the retired wallet activation stages are not a
release lane. Validate billing changes in the PR's isolated Preview, including
shared credit admission, the 2% stop and direct charges.
Follow the authoritative Development Workflow for integration. Customer Convex
synchronization runs only from clean canonical main after matching production
web is live; never deploy it from a feature worktree.

## Retired holds

Nothing reserves or holds money before a call, and nothing reconciles a hold afterwards. The reservation engine, its expiry and stale-hold crons, the reconciliation queue and audit script (`billing:audit:reconciliation`), the released-cost recorder, the operational margin report and the harness exact-cost correction are deleted. Holds left from before were released, never charged, by `billing/retireHolds:releaseRetiredHoldsInternal` (see `billing-holds-and-machine-metering.md`, "Retired holds"). The `budgetReservations` table keeps its history until a later change deletes it.

Approval-paused SDK steps charge their known model usage before suspension.
WorkflowAgent returns these steps through its end callback without a step-end
callback; the Harness deduplicates callbacks by invocation step number and advances
the receipt identity once.

## Post-plan maintenance queue

- [ ] Fix the unrelated on-prem Convex inventory mismatch in the existing chat and auth files.
- [ ] Fix the unrelated conversation smoke-test index mismatch.

## Workspace-funded continuation

Versioned Harness tasks have no lifetime cap and never pause for funding. Before
each model call the dispatch reads the real workspace balance; under 2% it tries one
automatic top-up to the 2% line and otherwise ends the run with `WORKSPACE_FUNDS`.
Continuation rechecks current membership, paid admission and execution ownership.
BYO credentials do not bypass workspace admission. The selected model is retained;
no budget failure recovers through a free or alternate model.

Automatic top-up claims require the current verified paid period as well as active
billing, explicit off-session consent, the bound customer/payment method and the
monthly ceiling. Pending or ambiguous payments retain one stable payment identity;
retries cannot create another charge or credit the wallet twice. Existing prices,
included credit, configured markup and subscriptions remain unchanged.

## Preview fixture recovery

Paid and Computer fixtures compose through the comma-separated Preview fixture
setting. Internal `dev/qa:recover` accepts only the configured QA identity's known
fixtures on Preview, with an idempotent request ID and audited recovery. Paid
refill accepts only synthetic active plans and preserves consumed spend and
provider billing history. Free recovery resets only recent QA
turn/transcription counters. It is separate from normal seeding and never funds
a provider account. Test actual Stripe checkout/events separately from fixtures.

A shared Stripe test account broadcasts events to all registered PR endpoints.
Preview refuses live-mode events and ignores metadata-bound billing events whose
account does not exist on that backend, before recording or applying them.
Production retains its transactional retry behavior for missing-account failures.
Each PR backend needs its own endpoint signing secret; test-key configuration
alone does not establish webhook delivery or payment acceptance.

Preview payment provisioning is part of billing-enabled builds. The scoped helper
reuses a metadata-bound test endpoint, persists its signing secret only on the
owned backend, and repairs event subscriptions. The trusted controller confirms
endpoint deletion before backend cleanup. Test-key mode and endpoint/backend
ownership are independently checked; configuration success is separate from
actual checkout, signed delivery, billing persistence and cancellation acceptance.

The optional `exhausted-workspace` fixture provides a separate Free workspace
whose turn/transcription quota is consumed without provider requests. Explicit
recovery resets only that workspace's counters; rebuilds preserve the result.
Use it to verify the denial and recovery paths without consuming real model runs.

A separate Preview provider guard caps metered spend across all wallets,
independently of synthetic credits. It defaults to $5 per PR, with an explicit
acceptance override up to $25. Settled cost is durable; synthetic refills and
period rollovers do not reset the guard. Every direct charge and machine meter
tick is recorded first and then reports `budgetLow` once recorded spend reaches
the cap, so Preview work stops after the current step and machines stop. The
check before a call does not read the guard, so one more call can start after
the cap is reached. Production never reads it. See Billing Holds and Machine Metering for provider-account limits and
excluded external charges.

Browser interaction is billed through the bound Computer's machine lease and
ordinary model usage. The separate browser-task provider and charge path are
retired; historical browser-task ledger rows remain visible.

Hosted transcription uses the shared quota policy: absent or zero legacy seconds
limits do not block a credit-funded paid workspace. Positive seconds caps, paid
plan admission, the 2% check and the direct charge of the reported duration
remain enforced.

The owner-funded boundary guard follows the current Act orchestration, Harness
model dispatch and Convex knowledge payer path. It also rejects retired Postgres
and desktop billing implementations and native client-calculated usage writes.

## Preview test plan

On a PR preview, workspace owners and admins can press **Make paid for testing** in Billing. It writes the same
`preview-fixture` paid subscription the preview seed uses, with a $5 synthetic allowance that granting again never
refills, so QA (people and agents) can run paid work on any workspace without a card. The route answers 404 unless the
deployment has a provisioned PR preview origin, and `billing/previewTestPlan:grantByServer` refuses on any non-preview
Convex deployment, so it can't make a production workspace paid.

## Usage markup configuration

`OVERLAY_USAGE_MARKUP_BPS` is required on Next and its matching Convex deployment.
Set it to `2500` to retain the current 25% rate. This controls provider-cost billing
for inference, tools, memory/embeddings and Computer compute; it does not change
Stripe prices, subscription amounts, included credit or existing account records.
Shared pricing helpers require an explicit rate and never read environment values.
Missing, negative or non-integer configuration rejects billing rather than silently
falling back. The historical `markup_25_v1` account identifier is retained for
compatibility; it is not the runtime rate. New accounts record the configured rate.

Before releasing this contract, set and read back the same value in Vercel Preview
and Production, the shared Convex Preview configuration and matching backends.
Configure local engineer-owned Next/Convex environments too. Unit runners use an
explicit test fixture. Do not change the rate independently during active billed
work: the check and the charge must use the same policy. A future rate
change requires a coordinated rollout of Next and Convex.

Background memory extraction charges SDK-reported token usage on structured-output
validation failures using the same pricing as successful calls.
Invalid output is never stored. A call with missing usage or unknown pricing charges
nothing and logs the gap.

## Data and APIs runs

`run_api` follows the same direct-charge path as web search: the 2% check before, then a charge of Monid's `reportedCost` with the usage markup after, under the operation id `monid.run:<runId>`. Its Monid `maxCost` is the remaining budget without the markup, so a run cannot overspend the workspace. See `monid.md`.

## Media receipts

Use the gateway cost or a matching generation lookup first. Use catalog pricing only with sufficient usage data. Never assume the highest video tier. Reuse the output operation ID on a ledger retry. A saved delivery with recorded=false needs reconciliation. Temporary chats keep no output record.

## Media inputs

Validate local image access before starting a provider job. A failed reference check or staging operation must never create a generation charge. Staged inputs count against the global storage guard and are removed after the provider call.

## Code Mode

The operator pays the configured sandbox provider. Public runs do not allocate persistent computer leases or debit workspace compute credits. Keep provider spending limits in place. The server requests a limit of ten starts per workspace per hour and one start per call ID per day from the deployment rate limiter. In-memory limits are process-local. These controls are not a durable billing ledger.
