# Agent guide

The rules every coding agent needs. Details live in the docs listed below: read the
ones for your area before you start, and update them in the same change.

## How to work

- Explain security, auth and billing setup in plain language, not only as code or variable names.
- Run deploys, tests and shell work yourself when you can. After substantial work, give a short QA checklist: commands, routes and what should look normal.
- Debug Convex, WorkOS and Stripe from the actual error log or network response.
- Run the smallest check that covers the change. Targeted ESLint on changed files is fine when unrelated generated or mobile issues block the full lint.
- After each merge, say what changed. Keep merged, deployed, enabled and verified in production separate.

## Branches, previews and releases

Read `internal/develop/Development Workflow.md` before any branch, worktree, PR or
merge. It is the only workflow guide.

- **Cloud Builders** use one `<agent>/<slug>` worktree, named after the agent that creates the branch (such as `claude/` or `codex/`), open a draft PR to `main`, and stop when it is ready. **Integration** reviews it, uses the merge queue and verifies production.
- **Local laptop agents acting as `DevelopedByDev`** may push directly to `main` without a PR or repeated approval. Run proportionate checks, review the diff and ancestry, preserve unrelated edits and only fast-forward. Then verify the published SHA and the native Vercel production deployment.
- Only `DevelopedByDev`, or Integration acting as it, merges. Required approving reviews stay at zero. Never force-push, rebase-merge or delete release branches. Other rule bypasses need explicit authorization.
- `main` deploys to production (`overlay-landing`) through Vercel's native Git integration. Keep `git.deploymentEnabled.main=true`. Don't recreate a custom deployer, a production Vercel token or the retired staging lane.
- **Previews are opt-in** with `needs-preview`, at `https://pr-<number>.preview.overlay.works`, each with its own Convex backend. Test only when the URL serves the PR's current head. Never create per-feature keys or turn off protection.
- **QA is already approved** on the current PR Preview with existing test credentials, including sandbox Stripe upgrades. Production changes, real charges, destructive actions and merges outside these rules are not.
- Keep Vercel's Enhanced build machine and one build per branch (`WAIT_FOR_NAMESPACE_QUEUE`). Read the actual failure before changing settings.
- Required CI must fail if a lane fails, is cancelled, is missing or is unexpectedly skipped. Never report any of those as a pass.
- **Boat exception:** shared Preview credentials don't expire, except Boat's, which can last 365 days at most. The owner approved the `overlay-preview` key through 2027-10-15. Before then, renew it with the same limited scope and update the shared Preview settings.

## Convex and secrets

Read `internal/develop/convex-workflow.md` before deploying.

- PR builds deploy only their own preview backend. Deploy customer production (`colorful-chickadee-419`) only for backend changes, from clean, current canonical `main`, after the matching web is live.
- Never deploy shared dev or production from a feature worktree, or pass `.env.local` to production. Use `bun run dev` with your own dev backend. `dev:with-convex` is only for a personal dev backend you chose explicitly.
- Use the saved `CONVEX_TEAM_ACCESS_TOKEN` from the secure secret store for Preview QA access instead of asking for per-PR keys. It must never replace the preview controller's project-scoped key.
- Preview cleanup must never delete dev, production, other-project or unclear backends, and always refuses `colorful-chickadee-419`.
- Never log, commit or expose credentials to the browser. Keep private access links, tokens and cookies out of logs, PRs and screenshots.
- Session and encryption secrets belong only on Next/Vercel. Each Convex deployment needs its own matching `INTERNAL_API_SECRET` and `INTERNAL_SERVICE_AUTH_SECRET`, and the two must differ.
- Customer web must never contain operator UI, APIs or secrets. Those belong in `apps/admin` (`internal/develop/admin-console.md`).

## Code

Read `internal/develop/codebase-facts.md` for the details.

- This one repository and Bun install cover web and backend (root), `apps/desktop`, `apps/mobile`, `apps/chrome` and `apps/admin`. Apps import shared code from `packages/*`, never copies, and each workspace declares what it imports. Only `desktop-v<version>` releases may be marked latest.
- Layers are `src/features/<domain>/`, `src/components/`, `src/server/` (server-only) and `src/shared/` (runs anywhere: no Node built-ins, ad-hoc `process.env`, `@/server/*` or `'use client'`). `convex/` imports `@/shared/*`, never `@/server/*`. Don't combine Convex modules in one `index.ts`.
- Convert notes only through `@overlay/app-core/note-markdown`. Agent note writes must include the revision they read.
- If a `files` row has `textInObjectStore: true`, read its full text with `fullText: true` or `readObjectStoreText`. Writing `content` back cuts off the file.
- A new tool id in an existing agent tool group needs a `LATER_GROUP_MEMBERS` entry, or saved agents lose the whole group.
- Apply harness improvements to both synced cloud runs and Desktop “This Computer” private runs. Share behavior through the bridge package when possible, test both paths, and track the Agent Host and Desktop release for local availability. Document any runtime-specific exception.
- Overlay runs only its own agent harness. Don't bring back connected agents (Codex or Claude Code over ACP). Missing Preview settings don't mean a product is off.
- Name public npm packages `@layernorm/overlay-<component>`. Workspace-only packages may use `@overlay/*`.
- Blocked browser storage must never crash the app. Wrap sidebar panels that call `useSearchParams()` in `Suspense`.

## UI and mockups

Read `internal/develop/interface-design.md` before any UI work. It covers brand
marks, agent avatars, navigation, model menus and live replies.

- The owner's standard for design is very high, and first attempts have often been rejected. Build the simplest, cleanest version that matches the app, and look at it before calling it done.
- In dark mode, use dark gray surfaces and buttons with light text, never full-white cards or full-black buttons. Use Lucide icons, not emoji or decorative icon sets; the sidebar and page headers use the app's own set, `@overlay/ui/icons`.
- Use `@overlay/ui` controls. A native control needs an `overlay:raw-control` comment with the reason and an ESLint suppression beside it.
- Agents are creatures, except the default Overlay agent, which is the `OverlayMark`. Use the record's `isDefault`, never a name or color.
- Never show Projects or Knowledge as sidebar sections. Memories are in Settings.
- Never put logos on tool rows or pulse a mark. Support reduced motion. Stream text in complete formatted chunks, without flicker.
- Make prototypes as one standalone HTML file in `internal/plans/mockups/` before adding app code or routes, never a `feature.mjs` patch bundle. Copy the real app shell, tokens and spacing by looking at the built app (`internal/plans/mockups/README.md`). Use `artifacts/` only when asked, and never force-add it.
- For every browser step (mockups, QA, previews), use the Chrome extension that matches the active agent. Codex uses Codex for Chrome, Claude uses Claude for Chrome, and Overlay uses Overlay for Chrome. Never use the in-app browser pane. If `file://` is blocked, serve the folder with `python3 -m http.server`. Don't ask the owner to unblock browser access.

## Documentation

Update docs, plans and `CHANGELOG.md` in the same PR or direct push as the change.

- **Changelog:** every change adds one or two plain sentences under Unreleased in the root `CHANGELOG.md`: what changed and why it matters. This includes docs, dependencies, tests and CI. Put detail in the PR. Move older entries to `internal/changelog/<year-month>.md` each month.
- **Plans** go in `internal/plans/` with an accurate `Status:` line. Keep merged, deployed and accepted work separate, and say what's untested. When the last phase lands, delete the plan and move anything unfinished to `todos.md`. Delete mockups when their features ship.
- **Living docs** go in `internal/develop/` and record short decisions and reasons. Add new ones below, and fix outdated ones when you find them. `docs/` is only the public site.
- Keep dated audits and evidence in the PR or a private store. This repository is public, including `internal/`: never commit production metrics, customer names or infrastructure internals.

Update the matching doc in `internal/develop/` when its area changes:

| Area | Docs |
| --- | --- |
| Workflow, previews, releases, CI and browser QA | `Development Workflow.md`, `browser-testing-with-agent-browser.md`, `perf-baseline.md` |
| Convex and self-hosting | `convex-workflow.md`, `convex-native-chat.md`, `convex-only-self-hosting.md`, `e2b-sandbox.md` |
| Code structure, modules and settings | `codebase-facts.md`, `feature-modules.md`, `customization.md`, `cache-components-design-decisions.md`, `docs/developer/contribute/architecture.mdx` |
| API: any route's path, methods, behavior, auth or files | `api-route-catalog.md`, `api-source-of-truth.md` |
| Web, desktop, mobile, Chrome and admin | `surfaces.md` (including feature parity), `desktop-web-shell.md`, `mobile-push.md`, `chrome-extension.md`, `admin-console.md` |
| UI, agent threads, memories, agent memory and citations | `interface-design.md`, `memories.md`, `agent-thread-ui.md`, `long-threads.md`, `thread-memory.md`, `source-citations.md` |
| Agents, tools and outside apps | `tool-catalog.md`, `agent-to-agent.md`, `mcp-access.md`, `monid.md`, `slack-integration.md`, `unified-subscription-connections.md`, `overlay-free.md` |
| Computers, folders and private threads | `thread-folders.md`, `local-computer.md`, `private-threads.md`, `chat-import.md`, `computer-desktop-driver.md`, `agent-machine-idle.md`, `retire-overlay-cloud-agents.md` |
| Workspaces and billing | `workspace-and-personal.md`, `workspace-handle-rollout.md`, `workspace-billing.md`, `billing-holds-and-machine-metering.md`, `paid-first-rollout.md` |
| Docs hosting, integrations and finding past agent sessions | `docs-hosting.md`, `docs/developer/contribute/local-integrations.mdx`, `traversing-agent-conversations.md` |

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
