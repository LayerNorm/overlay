# Development Workflow

The one guide for branches, previews, QA, merging, CI and releases. Convex deploy
commands are in [Convex Workflow](./convex-workflow.md); browser recipes are in
[Browser Testing](./browser-testing-with-agent-browser.md).

| Who | Path to production |
| --- | --- |
| Cloud Builder | Feature branch → draft PR to `main` → preview QA when needed → ready PR |
| Integration | Review → main merge queue → verify the production deployment and smoke |
| Local laptop agent as `DevelopedByDev` | Checks and diff/ancestry review → fast-forward push to `main` → verify production |

Every push to `main` deploys web to production through Vercel's native Git
integration. There is no staging lane. GitHub PRs, checks and comments are the
record; do not keep a separate PR ledger.

## Standing approvals and limits

- Browser QA, end-to-end tests, regressions and sandbox Stripe upgrades on the
  current-head isolated PR Preview need no further approval. Use existing test
  credentials and the saved Convex access in Convex Workflow; don't request
  per-PR keys.
- This does not allow real customer charges, production changes, destructive
  operations or merges outside these rules.
- Only `DevelopedByDev`, or Integration acting as it, merges. No approving review
  is required while the sole maintainer cannot approve their own PRs.
- Never force-push, rebase-merge, reset or delete `main` or a release branch in use.
  Other rule bypasses need explicit authorization.
- Keep secrets, cookies, private access links and customer data out of commits,
  logs, PR text and screenshots. Never pass `.env.local` to production or copy it
  wholesale into a preview: it contains production keys.

## Branches and worktrees

One task owns one `<agent>/<slug>` branch and worktree from the latest `origin/main`.
`<agent>` is the agent that creates the branch, in lowercase: `claude`, `codex`,
`devin` and so on. Keep the name if another agent takes over. For example, Claude runs:

```bash
git fetch origin
git worktree add --no-track ../overlay-worktrees/<slug> -b claude/<slug> origin/main
```

One worktree covers every surface ([Surfaces](./surfaces.md)). Preserve other
agents' work and unrelated edits. Cloud Builders don't implement in the canonical
checkout; backend releases need it clean and on `main`. Land shared foundations
before dependent PRs, and give one owner to each shared file or contract.

After merge, confirm the work is in `origin/main`, preserve anything uncommitted,
then remove the worktree and its local branch. Use the app's archive tool for
worktrees the app manages.

## Builder

1. Read `AGENTS.md`, the task and the relevant living docs. Make routine decisions;
   ask only when a missing product decision or dependency blocks progress.
2. Implement with `bun run dev` and your own dev backend. Never deploy shared dev
   or production Convex from a feature worktree.
3. Update living docs, the plan being implemented and `CHANGELOG.md` (one or two
   plain sentences under Unreleased) in the same change. Plans separate merged,
   deployed and accepted work, and list what is untested.
4. Run `git diff --check` and the smallest checks that cover the change:

   | Change | Evidence |
   | --- | --- |
   | Docs | Link and docs checks, diff review |
   | UI | Targeted lint and checks, rendered check of the flow |
   | Shared contract | Contract checks and typecheck |
   | Auth, billing, tenants, secrets, migrations | Security and contract checks, rollback plan, isolated hosted QA |
   | Convex or runtime | Matching web and backend, contracts, preview QA, production smoke |

5. Push and open a draft PR. State the outcome, decisions, touched systems,
   dependencies, risk and rollback, exact checks, backend or migration steps and
   head SHA.
6. Decide whether it needs a preview, record why, and finish QA if it does.
7. Post the QA handoff. Mark the PR ready only when QA and required checks pass on
   the current head. Then stop: Integration merges and releases. Fix findings with
   new commits and repeat the affected QA. Don't force-push once review or QA starts.

To start one: "You are the Builder. Follow Development Workflow. Build: …
Acceptance criteria: … Scope: … Dependencies: …"

### QA handoff

Post this PR comment with a structured API or `gh pr comment --body-file`. A new
commit supersedes it. Without a preview, write `Preview: Not requested — <reason>`
and omit the hosted fields. If access, CI or acceptance fails, report `BLOCKED`
with the exact failure and keep the PR draft.

```markdown
## QA handoff

Result: PASS / BLOCKED
Tested PR head: <full SHA>
Preview: https://pr-<number>.preview.overlay.works
Deployment/backend: <deployment ID and isolated Convex backend>
Access: Vercel MCP / browser session / automation bypass
Checks: <commands and results; required CI status>
End-to-end flows: <actions, expected and observed results>
Persistence/error/permission cases: <results where relevant>
Evidence: <sanitized links, if useful>
Dependencies/backend steps: <or none>
Limitations/blockers: <anything unverified, or none>
```

## Integration

1. Take ready PRs in dependency order, then by the owner's priority, then by ready
   time. Keep going with independent PRs when one is blocked.
2. Read the full diff and relevant code. Check the base, scope, docs, changelog,
   plan progress and preview decision. The latest handoff must match the current
   head and cover the acceptance criteria. Add QA where the risk calls for it.
3. Comment with the reviewed SHA, accepted evidence or blockers, and queue decision.
   Read failed job logs before asking for changes. Resolve findings and conversations.
4. Enqueue once checks and QA pass. The queue tests the combined revision through
   `merge_group`; if that fails, fix the interaction. Keep meaningful merge commits
   and squash only trivial or noisy history.
5. Verify production as below. Add the main SHA, deployment ID and smoke result to
   the PR. Explain the change in plain language, and keep ready, queued, merged,
   deployed and verified separate.

To start it: "You are Integration. Follow Development Workflow. Review and merge the
ready PRs in dependency order, then verify production."

## Local owner path

The owner authorized local laptop agents acting as `DevelopedByDev` to push directly
to `main`, without a PR, the queue or repeated approval. Run proportionate checks,
review the diff and ancestry, preserve unrelated edits and only fast-forward. Then
check `origin/main`, the exact production deployment and the affected behavior.

## Previews

### When to request one

Add `needs-preview` for UI or interactions; auth, routing, cookies, uploads, payments,
streaming or persistence; isolated backend QA; environment or build changes;
anything CI can't settle; or requested browser QA. CI alone is usually enough for
well-tested patch or minor Dependabot updates, docs, tests, CI metadata, formatting
and type-only changes, unless the dependency is risky.

### How they work

| Setting | Rule |
| --- | --- |
| Project | `overlay-landing` hosts Preview and Production, with separate variable scopes |
| Builds | Root `git.deploymentEnabled` is `"*": false, "main": true`. Preview accepts REST API builds only |
| Machine | Enhanced (8 vCPU, 16 GB), on-demand concurrency, one build per branch (`WAIT_FOR_NAMESPACE_QUEUE`). Let running builds finish and read concrete failures before changing settings. A dependency change can make most of the restored build cache stale, and loading it beside a full recompile can run out of memory (`SIGKILL`, "Out of Memory"). Redeploy the same commit without the build cache; a plain retry restores the same stale cache |
| URL and data | `https://pr-<number>.preview.overlay.works` with its own `preview/pr-<number>` Convex backend |
| Credentials | Shared, inherited and without scheduled expiry, except the Boat key in `AGENTS.md`. Model budgets still apply. Never create per-feature keys |

- **Request:** `PR Preview Request` runs on ordinary `pull_request` events without
  secrets and sends only the PR number to `PR Preview` on `main`. Never use
  `pull_request_target` or `workflow_run`. The controller runs only trusted `main`
  code in `release-control`, uses `VERCEL_PREVIEW_TOKEN` and the Preview-scoped
  Convex key, and builds the exact SHA.
- **Assign:** the URL is assigned only after READY and backend checks. New commits
  build the new head. Builds find missing PR metadata by public branch and SHA.
  Reconciliation reuses healthy builds; a missing or expired backend needs a new one.
- **Skip:** unlabeled PRs pass as "Preview not requested" and still need CI. Forks
  and Dependabot events don't dispatch. Conflicted PRs may not either. A maintainer
  can label or dispatch internal PRs on `main`; dispatch never bypasses the label.
- **Clean up:** closing the PR or removing the label settles builds, then removes
  its URL, branch settings, Stripe test endpoint and Convex backend with its data,
  and confirms they are gone. The endpoint goes before the backend. Six-hour
  reconciliation retries and finds leftovers. Open labeled backends are renewed
  within Convex's five-day retention. Re-adding the label creates fresh data.
- **Protect:** backend cleanup accepts only the pinned project Preview key, exact
  PR ownership and project `1649204`. It rejects broader or other-product keys
  before any API call, never deletes dev, production, other-project or ambiguous
  backends, and always denies `colorful-chickadee-419`.
- **Hosts:** closed and unknown hosts return HTTPS 404. `codex/preview-unassigned`
  only registers the certificate and never gets an alias. Use ordinary aliases,
  never the paid Preview Deployment Suffix. The domain is set in
  `src/shared/web/preview-origin.ts` and `scripts/release/preview-domain.mjs`. When
  no `pr-<n>.preview.getoverlay.io` host remains, remove that wildcard, the
  `LEGACY_PREVIEW_*` helpers and its GitHub App and WorkOS callbacks. A branch from
  before the 2026-11-21 move must merge `main` before its next preview.

### Test it

1. Run `node scripts/release/preview-doctor.mjs <PR>` (add `--require-full` to require
   every capability setting). It checks the alias against the current head and all
   settings. It proves configuration, not that the app works. Never create a key
   because a connector's list, capped at 100 entries, left one out.
2. Open the protected URL through Vercel MCP `get_access_to_vercel_url`, then return
   to the clean URL before capturing anything. Without MCP, use the existing
   `VERCEL_AUTOMATION_BYPASS_SECRET` and the exact-origin cookie recipe. GitHub and
   Vercel secrets don't reach a cloud VM by themselves. App sign-in is separate.
   Never disable protection.
3. Sign in with the sandbox identity or preview login recipe. Devin uses its saved
   Pro demo credentials, only on the canonical preview URL. Check the identity,
   workspace and plan: plans from other environments don't carry over. Report a
   missing fixture rather than claiming paid or permission coverage.
4. Use the changed flow as a person would, with synthetic data. Check the design,
   reload and persistence, errors, permissions and tenant boundaries, and the
   console and network when something looks wrong. READY or a successful fetch is
   not browser QA.
5. Test Free, paid, out-of-credit and multiple-identity cases separately. A seeded
   principal isn't a second login: configure `PREVIEW_MEMBER_LOGIN_*` and
   `PREVIEW_OUTSIDER_LOGIN_*`. Use separate sign-ins for session expiry, since copied
   storage state isn't a separate session. Workspace QA includes a rejected switch:
   the original workspace and unsent draft must come back, and unknown access shows
   a check in progress, not a payment prompt.
6. Run scheduled work through its normal schedule. It needs isolated providers,
   exact PR callback URLs and hosting access for the backend; browser access doesn't
   prove callbacks work. Email and webhooks also need Convex Workflow's test
   destinations. Use `computer_browser` on a Boat Computer (E2B if selected for
   self-hosting) for interactive pages, and check navigation, snapshots, approvals
   and the visible desktop on the same machine.
7. Clean up what you created and stop or delete Computers, checking metering too.
   Capture sanitized evidence first. Keep failed fixtures only for a short
   investigation while the PR is open.

A native Git Preview marked `BLOCKED` is expected. If the controller's deployment for
the same SHA is blocked, check source policy, REST permission and team access. For
other failures, read build and runtime logs, then reconcile. Older deployments and
the admin project's status don't count as evidence for a customer-web head.

### Fixtures and recovery

Every successful build safely reseeds `dev/seed:init`, since Convex runs
`--preview-run` only for new backends; a failed reseed fails the build. Shared
defaults add paid, Computer and exhausted fixtures. To choose them for one PR
branch, set comma-separated `OVERLAY_PREVIEW_QA_FIXTURES` on that Preview branch only.

| Fixture | Creates |
| --- | --- |
| `paid-workspace` | Preview QA Team, two principals, separate agents and a one-time $1 allowance |
| `computer-workspace` | Computer QA with $5 of synthetic credit and no machine. Allocate one at a time; $1 is below the startup floor |
| `exhausted-workspace` | Free Exhausted QA with its weekly counters used up |
| `native-thread-retirement` | Retired chat, agent thread and channel reply, with no running work |

Select the fixture's workspace before testing, and keep Personal free for checks that
should be refused. Fixtures refuse other environments, and rebuilds keep balances
and edits. Synthetic plans and credit don't prove payment or pay providers. If you
can't reseed by build, verify the backend and use a private file containing only the
Preview key, never `.env.local` or a production key:

```sh
npx convex run dev/seed:initQa '{}' --deployment preview/pr-<number> --env-file <preview-key-only-file>
```

The same command works with `dev/seed:initComputerQa` and `dev/nativeThreadQa:init`.

To reset a used-up fixture once the current head is READY, run the trusted workflow.
It checks PR, head and backend ownership, runs no PR code, and never changes the real
provider cap. It can be rerun safely and takes an optional non-secret `request_id`:

```sh
gh workflow run preview-qa-recovery.yml --ref main -f pr_number=<PR> -f fixture=paid-workspace -f available_cents=1000
```

It also accepts `personal`, `exhausted-workspace` and `computer-workspace`. Leave out
`available_cents` for the two free resets. These operator-only functions run directly
on the verified preview with the same key rules:

- `dev/qa:recover` takes a fixture and new `requestId`, plus a limited
  `availableCents` for paid fixtures. Only it can recover `funding-workspace`.
- `dev/fundingQa:init` takes `{"fixture":"synthetic"}` or
  `{"fixture":"stripe-test"}`. Each creates its own one-cent paid workspace and
  inert agent, and never changes existing balances. Use a priced model whose next
  call needs more than one cent, and confirm a real pause before recovery. The
  Stripe fixture creates no payment identity: add a TEST customer and payment
  method, set limited automatic top-ups in the owner UI, and verify the real TEST
  payment and credit. Never attach live payment details.
- `dev/qa:recoverRoute` takes the exact `routeKey`, `expectedReason` and a new
  `requestId`. Find the cause first. It refuses changed reasons, unsettled leases
  and priced routes. Refresh the catalog and pass new verification before retrying.

Billing-enabled builds create one owned Stripe TEST webhook and keep its secret across
rebuilds. A replayed Stripe test endpoint limit error triggers a fresh ownership and capacity check. A single stable recovery key allows a retry after capacity returns and recovers a lost signing-secret write. Other failures do not trigger this retry. Test a real payment, its events, replays and cancellation separately. Report
missing infrastructure as `BLOCKED`.

For a diagnosed build stall, set `OVERLAY_BUILD_DIAGNOSTICS=1` on that Preview branch
only, then remove it. It reports resource use to stderr, never environment values.

## Production

1. Vercel deploys `main` of `LayerNorm/overlay` to `overlay-landing`. Keep
   `git.deploymentEnabled.main=true` and automatic domain assignment. Don't recreate
   a custom deployer or production Vercel token. Commits that only change desktop,
   mobile or Chrome (and the changelog) skip the web build.
2. Find the `target: production` deployment for the exact SHA, wait for READY and
   check the live site. Queue branches (`gh-readonly-queue/*`) leave an expected
   blocked Preview status on the merged SHA; that isn't the production result, and
   the check must stay on. If production never starts, the local owner may push a
   small, real follow-up commit.
3. If Convex source, shared code it imports or its runtime dependencies changed,
   deploy `colorful-chickadee-419` from clean, current canonical `main` after the
   matching web is live. Web-only releases skip this. Harness readiness falls back
   only when the backend's capability marker is missing, never on authentication or
   network errors.
4. Run proportionate signed-in smoke on the changed flow, session and backend, then
   record the SHA and result. Smoke uses the synthetic account's actual personal
   workspace. Chat smoke waits for the transcript, the matching
   `data-overlay-chat-id` with `data-overlay-chat-hydrated="true"` and the heading,
   then selects Chat before sending. It checks a real reply and reload, and removes
   its own chats.
5. Use Vercel history for authorized rollbacks. Check web and backend compatibility
   first. Don't shrink an expanded schema or rewrite history.

Automatic Docker publishing from `main` cancels older `main` runs. Tagged and manual
publishing, required checks and Vercel builds are never cancelled by that rule.

### Operator console

`apps/admin` deploys from `main` to its own `overlay-admin` project and doesn't block
unrelated web releases. Its previews are manual: bind both backend URLs on the exact
branch to that PR's backend, match its secret and test operator, register the
callback, request the exact SHA, and clear the URLs afterward. Never use shared dev
or production. Blank shared URLs make unbound builds fail. Verify replacement callers
and signed-in admin before removing old endpoints. See [Admin Console](./admin-console.md).

### Dark release flags

`createReleaseFlags` (`src/server/releases/feature-flags.ts`) reads named boolean
PostHog flags once per request, using user and workspace IDs the server verified.
Missing flags, variants, errors, disabled analytics or a 300 ms timeout mean off.
Flags aren't access control. Keep the old behavior behind "off", test both, and
remove the fallback only when the previous release no longer needs it.

## CI

`main` ruleset `21959970` requires PRs, resolved conversations, the merge queue and
nine GitHub Actions checks. Ruleset `16007495` blocks force-pushes and deletion with
no bypass. Keep the rules in sync with check names. `main` runs all checks again after
merging, including for direct pushes.

- **Gate:** `Required Quality and Security Gates` always runs. It fails if a lint,
  type, build, test, secret, public-env or applicable dependency-review lane fails,
  is cancelled, is missing or is unexpectedly skipped. Docs, CodeQL, Semgrep and CLA
  are separate. PRs and merge groups both run; path filters exempt nothing.
  Dependency Review always compares the real base and head. Paid canaries stay in
  their own workflow.
- **Vulnerable packages:** a change fails only for high or critical problems it adds. `Daily dependency audit` fails
  for the ones `main` already has; whoever sees it red fixes it ([Surfaces](./surfaces.md)).
- **Runners:** pinned `ubuntu-24.04`, enforced by `workflow-contracts.test.mjs`.
  Measure with `node scripts/ci/ci-timing-audit.mjs` before changing runners or
  dropping tests. PR pushes cancel older runs; `main` and queue runs don't.
- **Install:** `.github/actions/ci-dependencies` pins Node patches and Bun, then runs
  `bun install --frozen-lockfile --ignore-scripts`. Queue runs don't save dependency
  caches, only `main` saves `.next/cache`, and signed desktop releases restore none.
  Never cache secrets or reuse installed packages in privileged publishing. Cache
  hits never replace checks; `--cache-hits` on the audit reports them.
- **Types:** generate route types before the standalone check. Pinned Bun's native
  checker is required in CI; local machines without it use `tsc`. Run
  `typecheck-benchmark.mjs` before changing it. Only the CI compilation lane may skip
  Next's duplicate check; hosted builds always check types and ignore
  `OVERLAY_SKIP_BUILD_TYPECHECK`. Keep reusable components out of route exports.
- **Build:** `next build --webpack` with the build worker, memory optimizations and
  `.js` aliases to TypeScript source. Config and Convex checks that need generated
  Workflow routes run after it.
- **Lint:** full cached ESLint is required. Web and admin set their own TypeScript
  roots. Don't switch to Oxlint unless `lint-oxlint-parity.mjs` shows equal rules.
- **Tests:** two Node 24 shards cover every ordinary tracked test exactly once and
  check this. Package suites stay whole, and gateway tests run once in the
  react-server group and report `Schema and Routing Contracts`. Render tests load
  style, JSX and server-only shims before importing components. Run
  `bun run test:all` for ordinary and mixed suites, or
  `bun run test:integration -- --list` and `--only <group>` for live ones. Choose
  credentials explicitly, never production's. Register live-only suites in
  `scripts/ci/integration-tests.mjs`; empty selections fail.
- **Choosing tests:** `affected-shadow.mjs <full-base-SHA>` only advises. Don't skip
  tests until it matches full runs and catches deliberate failures. Keep process and
  file isolation unless Linux measurements and leak tests prove a change safe.
- **Checkout:** lint, type, build and test lanes skip `internal/plans/**/*.html`.
  Secret and public-env scans read everything.
- **Build caches and large HTML:** Secret Scan also runs
  `scripts/ci/check-repo-bloat.mjs` on every new commit. It blocks `.next*` and
  `.turbo*` folders and HTML files over 1 MB, even if a later commit deletes them.
  To fix a PR, move its work to a new branch without those commits; squash-merging
  doesn't pass the check. Replace any secrets in a cache that was pushed. The
  pre-push hook runs the same check, which matters most for direct pushes to
  `main`, where CI runs too late to block them.
- **Action updates:** CodeQL init, analyze and SARIF upload must share one commit pin.
- **Convex function contracts:** the static lane and pre-push (when `convex/` changes) fail on Convex changes
  that would break callers built against main, such as agent turns still running on an older deployment
  (`convex-workflow.md#function-contracts`). On direct pushes to `main` the hook is the only gate before deploy.
- **Pre-push hook:** `bun install` turns it on; after `--ignore-scripts`, run
  `bun run hooks:install`. Each worktree uses its own copy of the hook. It checks for
  build caches and large HTML, lints the pushed range, then checks web or admin types
  when their inputs change, never single files. It needs a clean pushed HEAD. Docs
  and test-only pushes skip types. An emergency local skip never skips CI.

### Windows and Linux desktop installers

`Desktop release` builds them with the Mac app and publishes all three in one `desktop-v<version>` release, only if every
installer passed its tests. The bundled host comes from npm, so publish the Agent Host first when a release needs new
host code. To try a commit, run **Desktop Windows and Linux installers** on it: it bundles that commit's host and keeps
the installers as run artifacts for seven days. Never attach those to a release. Verify an installer with
`gh attestation verify FILE --repo LayerNorm/overlay --signer-workflow LayerNorm/overlay/.github/workflows/desktop-preview.yml`.
The download page offers the installers from the latest release. npm's file servers can lag a few minutes behind a new
Agent Host: start the release only once both packages' `.tgz` files download, or the installer builds fail with a 404.

Package suites that build first and use Bun’s test API run under Bun in CI. The runner passes only the files assigned to the current shard.
