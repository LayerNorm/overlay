# Pricing tiers: Free, Personal, Teams, Enterprise

Status: phases 1–5 built on `claude/pricing-tiers` (tiers and Change plan, Teams gate, Free limits, pricing page, onboarding and Billing), with unit and Convex tests passing. Not merged, deployed or checked on a preview yet; the Stripe portal setting is an operator step. Phase 6 (deleting trial code) waits until no trial is running. The owner approved the mockup, the Free limits, dropping the 3-day trial and listing single sign-on under Enterprise on 2026-12-04.

## The plans

| Plan | Price | Who | Scopes | Cloud |
| --- | --- | --- | --- | --- |
| Free | $0 | One person | Personal | Desktop threads with the person's own keys or provider connections. 1 GB storage, unlimited memories, 100 synced threads. No hosted models, cloud threads or Computers. |
| Personal | From $8 a month, any amount up to $500 | One person | Personal | The amount becomes usage credit, as today. |
| Teams | From $50 a month, any amount up to $500 | Members, no seat fee | Workspace and Personal | Shared usage credit. |
| Enterprise | Custom | Self-hosted | Both | "Talk to the founder" (`MARKETING_SALES_URL`). No in-app plan: billing is off on self-hosted deployments. |

## Decisions

- **One Stripe price.** Both paid plans keep the $1 unit price; the amount is the quantity. The tier is `overlayPlanTier` in the subscription's metadata and `planTier` on `billingAccountSubscriptions`.
- **A Teams plan under $50 counts as Personal** (`effectivePlanTier`), so a quantity changed outside Overlay can't keep Teams below its price.
- **Plan changes happen in Overlay.** **Change plan** sets the tier and amount through Stripe (`subscriptions.update` with `always_invoice`: an upgrade is charged at once, a downgrade becomes customer balance). The Stripe portal keeps payment methods, invoices and cancellation only; its quantity change is turned off in `scripts/db/stripe-variable-pricing-setup.ts`.
- **Existing paid plans have no tier, so they are Personal.** Workspaces with other people keep their members and data but can't invite anyone or use Workspace mode until an owner picks Teams.
- **Teams-only, enforced on the server:** invitations (create and accept), creating anything in the workspace scope, moving to the workspace, workspace channels and workspace agents. Without Teams the app shows Personal mode only.
- **Free counts per person in their workspace.** Synced threads are counted when one is added, and memories have no limit; storage keeps the existing per-person counter with the new 1 GB Free cap. Paid storage is 10 GB for every $8 of plan.
- **The trial is gone.** No new trials are offered; checkout never sends `trial_period_days`. Trial code, tables and fields are deleted once no trial is running.

## Phases

1. **Plan tier contract.** `PaidPlanTier`, minimums and `effectivePlanTier` in `src/shared/billing/billing-pricing.ts`; `planTier` through checkout, Stripe metadata, the webhook, `upsertByServer`, the billing summary and entitlements.
2. **Teams gating.** Invitations, workspace scope, channels, agents and the mode switch.
3. **Free.** Desktop threads run free with provider connections; synced-thread and storage limits with plain messages where they stop.
4. **Billing UI.** Plan picker (Personal or Teams, amount) for upgrade and Change plan; onboarding offers Free, Personal or Teams; trial UI and copy removed.
5. **Pricing page.** Built from the mockup.
6. **Delete the trial** (code, Convex tables and fields) after checking no trial is running in production.

## Release

Web first, then customer Convex from clean `main`. Before release: run the Stripe setup script against live Stripe to turn off portal quantity changes (operator step, owner approval). Rollback: revert the web; the `planTier` field is optional and older code ignores it.

## Untested

Everything until the PR preview's QA: Stripe test-mode checkout for both tiers, Change plan between tiers, invitations refused without Teams, Free desktop threads and the three Free limits.
