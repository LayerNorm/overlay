# Todos

## Importing chats from other AI apps

Background: `internal/develop/chat-import.md`.

- [ ] **Open a real export from ChatGPT, Claude and Gemini** (added 2026-12-27). The readers were tested only on made-up files. Check edited messages in ChatGPT, exports split over several files, and whether Gemini keeps chats together.
- [ ] **Release the desktop side** (added 2026-12-27). Coding chats need a Desktop release, after the owner tries a local build. No Agent Host release is needed.
- [ ] **Try a multi-gigabyte export in a browser tab** (added 2026-12-27). Files are read a piece at a time, but nothing that large has been tried.
- [ ] **Summarize very long chats before Continue, and add Cursor and OpenCode** (added 2026-12-27). Today the agent gets the newest part of a very long chat.

## Agent speed

- [ ] **Find out why each cloud Computer call takes about 4 seconds** (added 2026-11-30). On a preview, a 2 ms command started about 4 seconds after the one before it. Measure each part: access checks (`authorized-tools.ts`, `native-tool-steps.ts`), the Workflow step, the Computer lease, and the provider starting the command and checking for its result (Box checks every 750 ms, `packages/overlay-sandbox-runtime/src/box.ts`). Don't weaken access checks. Background: Phase 4 in `internal/plans/CODING_TOOLS_PLAN.md`.
- [ ] **Try codemode: agents write a short script that calls their tools** (added 2026-12-02). Like [pi's `codemode`](https://docs.pi.dev/latest/cli#tools), a script in a sandbox (pi uses QuickJS) calls tools, MCP tools included, runs them in parallel, and filters large output so only the result reaches the model. This saves calls and context, and lets people and agents build their own workflows from existing tools. Every call inside a script must still go through the same access checks, approvals, locks and billing as a direct call. Background: `internal/plans/CODING_AGENT_PARITY_PLAN.md`.

## Moving threads between the cloud and a computer

Shipped in PR 779: `internal/develop/private-threads.md` ("Moving a thread").

- [ ] **Publish the Agent Host and desktop releases that carry the computer side** (added 2026-12-11). Only after the owner tries the local build: Agent Host on npm first, then the desktop pin, then the desktop release (the "Releases" section of `private-threads.md`).
- [ ] **Check a computer thread's model call on a real build** (added 2026-12-11). Preview QA couldn't: Vercel protection answers the host's model calls with 401 on previews. QA confirmed that the host received all of the earlier text.
- [ ] **Keep file versions when a folder mirror replaces a changed file** (added 2026-12-11). Today a mirror back to Files may make new file rows instead.
- [ ] **Delete a synced thread's earlier cloud parts when it is deleted on the computer** (added 2026-12-11). Today they stay hidden in Convex.

## Proactive agents

Shipped in PR 777: `internal/develop/interface-design.md` (Work, Daily check-in) and `internal/develop/tool-catalog.md`.

- [ ] **Confirm a daily check-in fires on its own at its time** (added 2026-12-10). QA ran a check-in with Run now; a scheduled 9:00 AM run was not watched. Check an agent's "Daily check-in" thread the morning after it is turned on.
- [ ] **Let outside events wake an agent** (added 2026-12-10). Left out of the first version on purpose: an email, a Slack message or a webhook would start a turn the way the check-in does. Proposals, follow-ups and the employee prompt already cover what the agent does once it is awake.

## Agents as the way in (MCP gateway)

Shipped: `internal/develop/mcp-access.md` ("Agents as the way in").

- [ ] **Pay for a plan inside the connection flow** (added 2026-12-05). Today a workspace made on the consent page starts on Free and the agent sends a Billing link later (`start_plan_change`). Paying during sign-up would need a checkout `returnTo` that comes back to `/oauth/authorize` with the request, and the checkout check that the billing page runs now.
- [ ] **Show approval requests in Overlay too** (added 2026-12-05). Role changes and removals reach the person only as the link the agent gives them. A notification or a card in Settings → Connected apps would let them approve without it.

## Overlay in Slack (needs Divyansh)

Plan: `internal/plans/SLACK_WORKSPACE_OVERLAY_PLAN.md`. Setup and status: `internal/develop/slack-integration.md`.

- [ ] **Create the test Slack app for PR Preview QA** (added 2026-11-23). At api.slack.com/apps → Create New App → From scratch:
  - OAuth redirect URLs: `https://pr-607.preview.overlay.works/api/v1/integrations/slack/oauth` and `…/api/v1/integrations/slack/link/callback` (for later PRs, the same paths on that PR's preview).
  - Bot scopes: `app_mentions:read, channels:history, channels:read, chat:write, groups:history, groups:read, im:history, im:read, im:write, users:read`.
  - Event Subscriptions request URL `…/api/v1/integrations/slack/events`, with the bot events `app_mention`, `message.im` and `app_uninstalled`. Save this after the preview is live, because Slack checks the URL.
  - Interactivity request URL: the same `…/api/v1/integrations/slack/events` (Phase 2 approval and private-handoff buttons).
  - App Home: Messages tab on.
  - Preview environment on `overlay-landing`: `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_SIGNING_SECRET` and `SLACK_ENCRYPTION_KEY` (`openssl rand -base64 32`). Then tell the agent so it can run the Slack QA end to end.
- [ ] **Confirm web-reply attribution** (added 2026-11-23). Phase 2 posts a member's web reply into Slack as the Overlay bot, with their name on the message. Posting as the person would need Slack user tokens, or `chat:write.customize`, which the plan rules out. Change this if you want it to look different.
- [ ] **Confirm what Slack users without an Overlay account get** (added 2026-11-23). Phase 1 only offers *Ask them to link*. *Channel access only* (answers without workspace data) is Phase 3.

- [ ] **Decide who pays for Slack answers to people without an Overlay account** (added 2026-11-23). *Channel access only* would let anyone in the Slack workspace ask Overlay, without workspace data or actions. They have no Overlay user, so the model cost has to land on the workspace, on whoever installed the app, or the option stays off. Phase 3 ships without it.

## Chief of Staff harness

- [ ] **Additional Slack audiences** — support DMs to Overlay, private channels and Slack Connect (shared) channels with explicit identity and audience policies. These are intentionally disabled in Phase 4.

- [ ] **Specialist-to-specialist communication** (added 2026-11-09). Today specialists only talk to the Chief through their assignment result (reply, blocker, failure); they cannot message each other. Design a permissioned way for one assignment to consult another (shared parent only, same requester authority, inherited shared-room restrictions, hop limit) without creating a second orchestration path. Depends on the specialist-to-Chief event path landing first.

## Work recurrence

- Add recurring tasks / a Repeat setting to the Work composer. This needs a persisted schedule field and a job that creates the next task.

## Observability

- [ ] **Measure first-reply time in production** (added 2026-11-06). Nothing reports how long a user waits for a reply's first text; `NEXT_PUBLIC_TTFT_DEBUG` and `TTFT_DEBUG` are off-by-default debug tools, and the server flag collects phases it never logs. Once the Convex-native chat work settles, send one PostHog event per reply with the time to first text, the model and whether it was a new chat, and no message content. Then compare typical and worst-case times over time.

## UI performance

Plan: the "Overlay web: UI snappiness plan (v2)" note. Baseline tooling: `internal/develop/perf-baseline.md`.

- [ ] **Virtualize long DM histories** (added 2026-11-09, deferred from the perf plan, PR 8). `DirectMessageExperience.parts.tsx` renders every loaded message, so the DOM grows as older pages load. Window `mainMessages` with `@tanstack/react-virtual` (variable heights, reverse anchoring). Must keep: scroll position when older pages load, stick-to-bottom, unread-boundary and deep-link jumps, day dividers and grouping (they read the previous item), `role="log"` with `aria-setsize`/`aria-posinset`, and focus when a row is recycled. QA in Chrome, Safari, Firefox and the desktop webview. Use the `dm-scroll` baseline numbers to decide when.
- [ ] **Add the desktop app to the perf suite** (added 2026-11-09). `npm run perf:baseline` only drives Chromium against the web app. Run the same four scenarios in the Overlay desktop app webview (cold start, thread switch, typing while streaming, DM scroll), so desktop gets the same targets and before/after numbers as web.

## Files on every computer (later)

Rules: `internal/develop/thread-folders.md`. Mount design: `internal/plans/mockups/files-on-computers-architecture.html`. The first version copies only a thread's chosen folders; these come after it.

- [ ] **Mount Overlay Files at `/overlay` on cloud computers** (added 2026-11-15). Lets an agent see the whole workspace and edits made in the app during a run, without copying anything in first. Build a WebDAV endpoint over FileService (list, read, save, create, move, delete; a save based on an older version becomes a copy; large files through short-lived links) and mount it with `rclone mount --vfs-cache-mode full`. Each computer gets its own short-lived credential, limited to workspace files and revoked when the computer stops. Phase 0 results (`scripts/qa/fuse-mount-check.ts`, `scripts/qa/boat-stop-control.ts`):
  - Boat computers support FUSE without extra privileges. List, search, reads, saves, rename, delete, a remount and a crash all work. Saves reach the server in about 6 s, and server changes show within about 5 s.
  - Mount at `/tmp/overlay-mnt` and link `/overlay` to it. A mount at `/overlay` itself stops Boat from stopping the computer; under `/tmp`, stop and resume work and the mount comes back running.
  - Start rclone in the background, not with `--daemon`, which breaks the control port. Keep that port on loopback so Overlay can tell the mount a file changed, and give a resumed computer a fresh credential through it.
  - Keep copying code: many small files are 20 to 40 times slower over the mount.
- [ ] **Personal and workspace computers** (added 2026-11-15). Today a Mac is a personal computer: only its owner's threads can run on it, and a workspace agent can't use a teammate's Mac. Give every computer a scope instead, personal or workspace, so a workspace can attach its own machines (a shared Mac mini, a VPS) that any member's workspace threads can run on. Needs: a scope on the computer record chosen when it is added, who may add and remove workspace computers, enrollment for headless machines without the desktop app, and the "Runs on" picker listing workspace computers to every member.
- [ ] **Google Drive folders** (added 2026-11-15). Drive folders in Files that agents can work in, saved back to Drive with Drive's own version history, and Google Docs converted to and from Markdown. Use our own Google sign-in and Google's file picker; keep Composio for the agent's ordinary Drive tools. First check whether the non-sensitive `drive.file` permission covers the files inside a folder picked in the file picker; Google's docs don't say. This needs a test OAuth client and a Google account. If it doesn't, full Drive access needs Google's review and a yearly security assessment.

- [ ] **Finish checking thread folders** (from the files plan, 2026-11-28). Its last update left these untested: two Macs at once, adding a Mac folder from the dialog, and the GitHub App end to end (the App had not been registered). Check current production settings first.
- [ ] **Show GitHub and Mac folders as rows in Files** (from the files plan, 2026-11-28).
- [ ] **File version history** (from the files plan, 2026-11-28). Files keeps only the newest version, so a bad agent save is hard to undo.

## Computers and remote control

Rules: `internal/develop/thread-folders.md`, `private-threads.md` and `local-computer.md`. A thread runs in the cloud or on this computer; a thread on this computer can Sync (read anywhere, mirror its folder into Files), and a cloud thread asks before it first uses one of the person's computers. These come after it.

- [ ] **Remote control** (added 2026-11-16). Continue a thread on your computer from the web or your phone. Today a synced thread opened elsewhere is read-only, with Continue in the cloud.
- [ ] **Allow once, and the card on the device** (added 2026-12-03). The ask before a cloud thread uses a computer is the usual Approve card and remembers the computer for the thread. Add "Allow once" and "Don't allow", and show the card on the computer itself too.
- [ ] **Two-way folder sync** (added 2026-12-03). Sync mirrors a folder on the computer into Files one way. Decide whether edits in Files should flow back, and what happens on conflicts.
- [ ] **Bundle the host's runtime with the desktop app** (added 2026-11-16). This computer starts its host with `npx`, so it needs Node.js installed. People without it see "Node.js (npx) was not found". Ship the host and a Node runtime inside the app.
- [ ] **Rename the stored `mac` computer kind** (added 2026-11-16). `conversations.work` still stores `{ kind: 'mac' }` and `source: 'mac'`, and the picker query returns `macs`. Rename them to `local` with a data migration once Windows or Linux can run local threads.

## Editor

- [ ] **Editor "Agent not found" on expired sessions** — the side-panel editor
  renders "Agent not found" (not a re-auth prompt) when the WorkOS token
  lapses mid-session: `agents.get` 401s → `loadFailed` → not-found copy.
  Consider distinguishing auth failure from genuinely missing agents.

## Self-hosting roadmap

Context: Convex is the only app-data provider (Phase 3 done). Enterprise
self-hosting runs the official `convex-backend` (`examples/customer-deployment/`),
and the SQL read mirror ships in `docker-compose.mirror.yml` (Phase 4 done).
Architecture + rationale: `internal/develop/convex-only-self-hosting.md`.
Frozen escape hatch: `postgres-self-host` branch pinned at `63cf2edb4` — the
last commit with the full bespoke Postgres provider (deleted on `main`); only
touch it if a customer explicitly requires a Postgres app-data backend.

- [ ] **Confirm FSL scope with Convex before building** — email/Discord:
  orchestrating `convex-backend` instances that exist only to serve Overlay
  deployments (including in customer premises) vs. offering managed Convex as
  a product. Get the answer in writing; enterprise procurement will ask.
- [ ] **Big Brain — per-customer lifecycle manager** (Phase 5, build when a
  concrete enterprise need lands). Scope v1 to single-customer deployments:
  provision (instance name → schema → `INSTANCE_SECRET` → admin key →
  container), health-check via `/version`, image upgrades with pre-upgrade
  `npx convex export`, scheduled export backups, standby promote on lease
  loss. Written against four portable interfaces — containers, Postgres
  provisioner, object store, DNS — so it works on any cloud. The OSS repo's
  `big_brain_client` crate shows the backend is designed for external control.
- [ ] **Big Brain — central fleet plane** — deferred harder: per-tenant
  routing, metering (`/metrics`, off by default), and multi-instance scaling
  only matter if Overlay hosts many tenants itself. Re-read the FSL before
  any managed-hosting shape; this version is closest to the license line.

## Workspace billing (deferred)

- [ ] **Per-agent spend caps** (deferred 2026-10-06). A workspace with a plan draws every run from one shared pool; per-member limits already exist (`configureSpendLimit`). A cap per agent or automation would stop one runaway resource from draining the pool. Not in the first version of workspace billing: build it when a pool is actually shared by several people. Needs: a limit keyed by resource id beside the member limit, checked in the same reservation path as `reserveWorkspace`, and a row on the workspace billing tab.

## Admin console

- [ ] **Separate WorkOS environment for the admin console** (added 2026-10-14). Today the owner is the only operator, so `apps/admin` signs in through the existing WorkOS environment, gated by `ADMIN_ALLOWED_USER_IDS` and `administrativePrincipals`. Before anyone else gets operator access, move admin sign-in to its own WorkOS environment: SSO through company Google Workspace, MFA required, no password or magic link. See `internal/develop/admin-console.md`.
- [ ] **Staff environment for other team members** (added 2026-10-14). When more people join, give them their own staff setup (accounts, roles in `administrativePrincipals`, access to the `overlay-admin` Vercel project) instead of sharing the owner's.

## Agent permission cards

- [ ] **MCP approval gate (Overlay tools called by Claude Code / Codex over MCP) still lets the agent move on.** `mcp-approval-gate.ts` waits 25 s for the answer, then returns "waiting for approval, call again" and the agent keeps responding meanwhile (hosts time MCP calls out in about a minute). The permission cards for the agent's own shell/file/tool requests now stop the transcript at the card (`partsUntilPendingRequest`); this path needs a real pause (progress notifications to extend the host's timeout, or holding the call until answered). Cards stay; improve, do not remove (owner, 2026-10-07).
- [ ] **Hold the agent's own output while a card is pending, on the host.** Today only the view stops at the card; sibling tool calls the agent started in parallel still run and appear after the answer.

## Unlimited threads (released 2026-12-01)

Web, Convex, Agent Host 0.10.0 and Desktop 0.9.0 are released. Mobile build 24 (1.0.0) is uploaded for TestFlight; it hasn't gone to App Store review. How it works: `internal/develop/long-threads.md`.

- [ ] **Prove the speed targets.** Single runs at 100,000 messages had no jumps, but don't prove "within 10% of 100". Agent Host deep search (1.5 ms) and starting a delete (49 ms) miss it.
- [ ] **Test what wasn't covered:** Safari, Firefox and screen readers; channels, DMs and reply threads past one page; Show the full reply, Progress and Changes, and turn and account deletion on a Preview; private threads on a connected API key and runs over an hour; production threads past 30 messages.
- [ ] **Mobile:** test on a phone, Android, VoiceOver, live Convex, very large replies and 100,000 messages. Pins and Saved don't open their message, message links and exact-message notifications aren't supported, and a half-typed answer is lost if its page unloads. Personal chats on iOS 17 and earlier draw every loaded row; check momentum scrolling on a phone first.
- [ ] **Explain a 212 px move** seen once in a 30-message agent thread and not seen again.
- [ ] **Costs to watch:** asking about a fact from message 1 in an 800,000-token chat cost about 10 cents on a cheap model. Branching a long thread indexes every copied message for search.
- [ ] **Remove old code** once nothing live needs it: desktop's old-host paths (`private-threads-legacy.ts`, `!supportsPages()`) now that 0.9.0 bundles host 0.10.0; web's support for desktop apps older than 0.9.0 after the minimum version moves; `getMessagesSince`, `getPublicByToken`, `getContextSummary`, `upsertContextSummary`, the old summary table and `ActContextService` fallback. Keep `rooms.messages` and `personal.getMessages` while released mobile apps use them.
- [ ] **Private thread search** can miss text in languages written without spaces.

## Dependency exceptions

- [ ] **Remove `minimumReleaseAgeExcludes = ["cross-spawn"]` from `bunfig.toml` after 2026-12-06 03:57 UTC**, and keep the 7.1.2 pin. Desktop's bundle still has cross-spawn 7.0.6 (Windows-only flaw); Dependabot PR 751 updates it.

## Carried over from finished plans (2026-11-28)

These plans' main work merged and the plans were deleted. Git history has the full plans. This is what they listed as unfinished; check current code before starting an item.

### Automations and connectors

- [ ] **Remove the old automation runner.** This is now Phase 2 of `internal/plans/HARNESS_SIMPLIFICATION_PLAN.md`, which lists its callers, the code to keep, the old fee and the checks to run first.
- [ ] **Keep the user's words in chat-drafted automations.** `draft_automation_from_chat` rewrote requests into generic steps and defaulted to 14:00 UTC.
- [ ] **Mark scheduled messages.** Show "Scheduled · 9:00 AM" on the message, and tell agent threads, not only chats, that it was scheduled.
- [ ] **Create the default role before API-only accounts run automations.** Without it, every run failed with `authorization_denied models.use`. The role is created when the app shell loads.
- [ ] **Check in production:** scheduled runs, runs waiting for an answer or approval, and connector sign-in returning to the original tab (Gmail and Slack, in Chrome and Safari, from Connectors and onboarding).

### Queue and steer

- [ ] **Server-side queue** that drains with the tab closed, plus *Steered* and *From queue* labels in the transcript.
- [ ] **SDK steering inside a run** once `WorkflowAgent` supports durable steering (vercel/ai#24448).
- [ ] **Check the gaps:** steering while a chat tool call is visibly running, and Stop pausing the queue in an agent thread.

### Prompt caching

- [ ] **Keep tool choice constant** for progress updates and final answers. Changing it misses the cache.
- [ ] **Use the 1-hour cache lifetime** only for automations and children that wait.
- [ ] **Store the cache hit rate per run** and show it in the operator console. Check that cache reads and writes are billed at their own rates, and confirm in a multi-step run that most input tokens after the first step are cache reads.

### CI speed

Measure with `node scripts/ci/ci-timing-audit.mjs` before and after each change. Never drop required checks.

- [ ] **Measure the cache changes** from PR 628: whether main fills the caches, and the PR hit rate.
- [ ] **Speed up compilation**, the slowest job: measure a larger paid runner, and separately Turbopack for CI and Vercel together.
- [ ] **Combine the three small checks** (secret scan, public env guard, dependency review) into one job. Needs a branch protection change.
- [ ] **Prebuilt runner image.** Needs GitHub larger runners, so decide after measuring compilation.
- [ ] **Balance test shards** using recorded file times.
- [ ] **Run only affected tests on PRs**, after proving that a hidden breaking change still fails. The merge queue keeps running everything.
- [ ] **Extend the local hooks** with staged-file lint and static guards, then fail jobs that go over a time budget once targets are met.
- [ ] **Decide on the GitHub Team plan** (owner), which raises the limit from 20 to 60 jobs at once.

### Brand

- [ ] **Check the O mark on desktop and mobile**: app icons, the desktop tray and onboarding, and the mobile adaptive icon and splash. Both were deferred from the web rollout, and some of this has changed since.
