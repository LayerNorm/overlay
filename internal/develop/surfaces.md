# Overlay surfaces in one repository

Every Overlay surface lives in this repository. The web app and its backend are
authoritative: `src/` and `convex/` define the product and its data, `packages/`
holds the code the surfaces share, and each other surface is a client of the same
backend.

| Surface | Folder | Stack | What it is |
| --- | --- | --- | --- |
| Web + backend | repository root (`src/`, `convex/`) | Next.js, Convex | The product, the `/api/v1` surface every client uses, and all durable state |
| [CLI](../../apps/cli/README.md) | `apps/cli` | Bun executable or Node bundle | Hosted chat, decisions, agent questions and automation runs, plus private agent threads, isolated local and Harbor turns |
| Operator console | `apps/admin` | Next.js | `admin.overlay.works`; see `admin-console.md` |
| Desktop | `apps/desktop` | Electron | Mac, Windows and Linux app that loads the web app and add OS integrations; see `desktop-web-shell.md` |
| Mobile | `apps/mobile` | Expo / React Native | iOS app with native screens over the same backend |
| Chrome extension | `apps/chrome` | Vite, MV3 side panel | Side panel that frames the web app, as desktop loads it, and adds "Add this page", current-tab sharing and browser control for agents; see `chrome-extension.md` |

## Rules

- **Shared code is imported, never copied.** A contract or component more than one
  surface needs goes in `packages/*` (or `src/shared/*` when it is web-isomorphic) and
  each app depends on it as a workspace package (`"@overlay/…": "workspace:*"`).
  `scripts/ci/desktop-web-shell-boundary.mjs` fails if the desktop keeps its own copy of the
  bridge package.
- **The backend changes first and once.** A feature lands in `convex/` and `/api/v1`, then
  each surface's UI uses it. Surfaces never talk to provider SDKs or Convex internals the web
  BFF owns (`check:no-direct-backend` in mobile, `check:no-provider-sdks` in desktop).
- **One change, every surface.** When a change alters a shared package, an API contract or
  a feature that exists on several surfaces, update the other surfaces in the same change or
  record the gap in the parity table below.
- **Paths from an app to the root go through `../../`.** Each app sits two levels below the
  repository root.

## One install: Bun workspaces

The repository has one install and one lockfile. Bun (`packageManager` in `package.json`,
currently 1.4.5) is the package manager and script runner; every app still runs on its own
runtime (Node.js for Next.js and scripts, Convex's runtime, Electron, Hermes).

- `bun install` at the root installs web, `packages/*` and every app from `bun.lock`.
  Workspaces: `packages/*`, `apps/admin`, `apps/chrome`,
  `apps/desktop`, `apps/mobile`. No app has a lockfile of its own; `apps/desktop/agent-host-bundle`
  keeps an npm lockfile because it pins the published Agent Host the app ships, and
  `examples/` are standalone.
- **Isolated layout** (`bunfig.toml` `linker = "isolated"`): each package sees only the
  dependencies it declares, so mobile keeps Expo's pinned React (19.2.0) beside web's.
  Importing a package you have not declared fails; add it to that workspace's
  `package.json` instead of relying on another workspace's copy.
- The native typechecker (`scripts/ci/typecheck-native.mjs`) is the same Bun, read from `packageManager`.
- **Supply chain:** `minimumReleaseAge` (7 days) in `bunfig.toml`; install scripts run only
  for `trustedDependencies` in `package.json`; CI installs with `--frozen-lockfile`.
  An urgent security fix may skip the wait only with the owner's approval and a review of its code: list only that
  package in `minimumReleaseAgeExcludes`, pin the exact version in `overrides`, and remove the entry when that version
  is seven days old. Check the `bun.lock` diff after any override change. A full install can also move others.
  Overrides can't be range-keyed. Prefer a parent update within its range, then a top-level
  override when one version fits everyone. When a parent pins an exact vulnerable version and
  other users need another major (as with `ws` 7.x for React Native), scope it:
  `"convex": { "ws": "8.23.0" }`. Bun 1.4.5 accepts nested overrides in our lockfile, but any
  install that re-resolves rewrites the whole lock, so edit `bun.lock` by hand (the overrides
  block and the affected entries), then confirm `bun install --frozen-lockfile` and a plain
  `bun install` leave it byte-identical. To move one parent's stale copy, scope an override to that
  parent (`"vitest": { "vite": "8.3.8" }`): deleting its lock entry makes Bun fall back to the
  hoisted version even when it doesn't satisfy the range.
- **`tar` is on two majors on purpose.** e2b, the only production user, brings `tar` 8. Build tools stay on 7.5.24:
  node-gyp 12 pipes a Node stream into `extract()` and Mintlify calls `x({ sync: true })`, and `tar` 8 removed both.
  Don't add a repository-wide `tar` override.
- **Production audit and licenses** walk `bun.lock` from a workspace's production
  dependencies (`scripts/ci/bun-lock.mjs`): `bun run security:audit` (web),
  `bun scripts/ci/security-audit.mjs --workspace apps/desktop` (desktop),
  `bun run license:check` at the root and in `apps/desktop`. On PRs, merge groups and pushes, CI sets
  `AUDIT_BASE_SHA`: the audit fails only for high or critical problems the change adds, and warns about ones its base
  already has, because blocking unrelated changes doesn't protect what is already deployed. A base that can't be read
  fails. Without a base every problem fails: release checks, local runs, and `dependency-audit.yml`, which audits `main`
  daily and stays red until each problem is fixed or has a dated exception. An affected version that the base doesn't have
  counts as added, even if it replaces another one. Don't use an exception to get an
  unrelated PR merged, and don't skip `minimumReleaseAge` without the owner's approval. The desktop SBOM comes from the
  same walk.
- npm still publishes `@layernorm/overlay-agent-*` (trusted publishing with provenance);
  `npm pack` and `npm publish` work in the Bun workspace. Each package's trusted publisher on
  npmjs.com must name `LayerNorm` / `overlay` / `publish-agent-host.yml` / `Production` exactly
  and allow `npm publish` (new ones allow only `npm stage publish`). npm can't edit one: delete
  and recreate it, then publish within 2 days or it expires. A refused sign-in shows as a 404
  on the upload; the reason is the `oidc` line in the publish step's verbose log. npm reviews an
  upload before it is public, so wait for it before rerunning the workflow or moving the desktop pin.
- **New host features ship web first.** Deploy the web version that accepts a new `LOCAL_TOOL_FEATURES` name before
  publishing a host that reports it, then move the desktop pin. An older server rejects all of that host's local tools.
- **Desktop host lockfile:** `apps/desktop/agent-host-bundle/package-lock.json` is npm's, so Bun's
  7-day rule does not cover it. After a relock, check publish dates and lock anything younger
  (except our own packages) to an older allowed version.

## Building, testing and releasing

| Surface | Checks | CI workflow (runs when) | Release |
| --- | --- | --- | --- |
| Web | `bun run lint`, `bun run typecheck`, `node scripts/ci/run-all-tests.mjs` | `Security Checks` (every PR and merge group; required) | Native Vercel Git deployment from `main` (Vercel installs with Bun from `bun.lock`) |
| Desktop | in `apps/desktop`: `bun run lint && bun run test && bun run build`, `bun run test:e2e` | `Desktop app` (`apps/desktop/**`, the bridge package, `bun.lock`) on macOS and manual `Desktop Windows and Linux installers` | `Desktop release` (all three systems): manual, from one full source SHA; publishes `desktop-v<version>` to this repository's Releases |
| Mobile | `bun run --filter '@layernorm/overlay-agent-*' build` once, then in `apps/mobile`: `bun run check`, `node scripts/lint-mobile.cjs`, node tests, `bun run test:native-transcript`, `bunx expo export` + asset verification | `Mobile app` (`apps/mobile/**`, `packages/**`, `src/shared/**`, `src/features/automations/**`, `convex/**`, `bun.lock`) | EAS Build from `apps/mobile`: EAS installs the workspace with Bun (`bun` in `eas.json`); `eas-build-post-install` builds the agent packages and shared Markdown CSS |
| Chrome | in `apps/chrome`: `bun run check`; bridge contract: `bun run --cwd packages/overlay-chrome-bridge test` | `Chrome extension` (`apps/chrome/**`, `packages/overlay-chrome-bridge/**`, `bun.lock`) | Built `dist/` loaded unpacked (frames overlay.works; `VITE_OVERLAY_APP_ORIGIN` selects a preview or localhost); no store release yet |

Monorepo installs go through `.github/actions/ci-dependencies` (Bun from `package.json`,
Bun's download cache, `bun install --frozen-lockfile`). The action pins Node.js 22 to
22.23.5 and Node.js 24 to 24.22.3. 22.23.5 bundles OpenSSL 3.5, which keeps Node's
default key shares (`X25519MLKEM768` and `X25519`); do not float Node 22 or set
`ecdhCurve` or a cipher list. Desktop release and preview recovery pass that same
22.23.5 patch to `actions/setup-node`. Web and self-host images use `node:22.23.5`.
`vercel.json` `services.*.runtime` accepts a lambda major such as `nodejs22.x`, not a
patch, so it does not pin the function runtime; Vercel's Node 22 runtime already offers
the hybrid. Signed desktop releases install without a restored cache.

- Root lint (`eslint.config.mjs` ignores `apps/**`), typecheck (`tsconfig.json` excludes
  `apps`), the test runner (`scripts/ci/run-all-tests.mjs` skips `apps/desktop|mobile|chrome`),
  Docker and Vercel uploads (`.vercelignore`) leave the other apps to their own workflows.
- **Web deploys skip other-app commits.** `vercel.json` runs `scripts/vercel-ignore-build.sh` as the `web` service's `ignoreCommand` (a top-level one is rejected when `services` is set):
  a production commit that only changes `apps/desktop`, `apps/mobile`, `apps/chrome` or
  `CHANGELOG.md` skips the web build. Preview builds always run. Anything shared builds.
- **Desktop updates.** Installed apps ask this repository's *latest* GitHub release for
  `latest-mac.yml` (Windows: `latest.yml`; Linux: `latest-linux.yml`), so one release carries all three. Desktop releases are therefore the only releases marked latest here; any
  other release must be created as a prerelease or with `--latest=false`. The workflow needs
  the `mac-release` environment (Apple signing and notarization secrets, `SENTRY_DSN`) and the
  `release-publish` environment. The updater follows the release marked latest and does not
  parse its tag, so `desktop-v<version>` works.
- **Moving updates here (done 2026-11-29).** Desktop 0.7.1 went out in both repositories with the
  same files: `desktop-v0.7.1` here and `v0.7.1` in the archived `LayerNorm/overlay-desktop`, where
  apps up to 0.6.0 look. A real 0.6.0 app updated to 0.7.1, which then looks for updates here. Keep
  `overlay-desktop` archived, with its releases and `v0.7.1` marked latest: older apps update
  through it. Later releases go out only here. The download page reads this repository too and
  drops `desktop-` from the version. 0.7.0 was published only here, before customers' apps looked
  here.
- **Test a desktop release before approving `release-publish`.** Publishing reaches customers at
  once. Install the build's signed app and send a private thread message on a connected
  subscription and on a connected API key.
- **Mobile EAS builds** upload the repository from the root and build `apps/mobile`. Mobile's
  `scripts/prepare-eas-workspace.cjs` refuses to run outside the monorepo, so a mobile build
  always uses the same shared code as web at that commit.
- **Mobile's Shiki chunks.** The shared Markdown DOM bundle lazy-loads Shiki as
  `./node_modules/...` chunks; Metro resolves them from `apps/mobile/node_modules`, so mobile
  declares `shiki` and `@shikijs/*` with the same range as `@overlay/ui`. Before the single
  install these chunks came from an unrelated hoisted Shiki 3 while the UI used Shiki 4.
- **Shared transcript actions.** Copy and download buttons in `@overlay/chat-react` and
  `@overlay/ui` go through `usePlatformActions` from `@overlay/ui/platform-actions`
  (browser clipboard and Blob download by default). Mobile's DOM transcript wraps each
  message in a `PlatformActionsProvider` so the native app performs the copy or download
  for exactly that message; never patch `navigator.clipboard` instead.
- **Mobile transcript tests and streamed text.** Shared Markdown paces streamed text word
  by word, so mounted transcript tests that grow a response must wait for the viewport to
  settle (`waitForSettledViewport`) before reading pointer targets or scroll baselines.
- **Mobile transcripts load in pages.** `services/messageWindow.ts` runs `src/shared/chat/message-window.ts`
  over Convex: one subscription per loaded page, ended when the page unloads. Start a new one for each
  thread, workspace and account. If any page can't be read, it clears every message. Read messages only
  through it; `convexPagination.ts` loads everything, so it is for chat lists. `lib/transcriptPaging.ts`
  decides what to load and keep, and both kinds of transcript use it. Offline copies save only the newest
  run of pages. They aren't saved per account, and nothing reads them; don't show them until they are.
- **Mobile rooms and agent threads use `TranscriptList`, not a FlatList.** A FlatList tracks rows by
  number, so it mounts the wrong ones when a page above the reader unloads. In `TranscriptList`, every
  loaded row keeps a box and only rows near the screen have content. A live reply, the row last tapped
  and, with a screen reader on, every loaded row stay mounted.
  iOS holds the reader's place (`maintainVisibleContentPosition`). But when content gets shorter, iOS
  first limits its place to the new length, then moves it by the full change. Brief space after the last
  row prevents this, so don't remove it without testing on iOS: React Native for web can't show the bug.
- **Mobile tab bar and tool rows match the web.** On iOS 26 the tab bar stays clear (no blur, background
  or shadow line) and never minimizes, because the minimized bar splits into two far-apart buttons and the
  default bar paints a band its glass capsule crosses. Agent replies describe tool calls with
  `describeToolCall` / `getDescriptiveToolLabel` from `@overlay/chat-core`, as one text line, never the raw
  tool name or its JSON.
- **iPad has a permanent sidebar** (`components/shell/PermanentSidebar.tsx`), shown by `AppShell` when `useIsSidebarPermanent()`
  is true, in place of the tab bar. Sign-in, setup and sheets still take the whole screen. A page is narrower than the window
  there, so measure with `useContentWidth()`, never `useWindowDimensions().width`. It is laid out like the iPhone
  app: one list at a time over a floating bar. Agents and Chats are the tab screens themselves, given a `sidebar` prop
  (`components/shell/sidebarList.ts`), and picking a list never moves the page. `sidebarSection` says which list a page belongs to.
- **Mobile video and sound need scripts on** in `NativeFileView`: iOS's own player controls are scripts, and without them the file
  never starts. Documents keep them off.
- **Mobile saved chats read live replies from Convex** (`liveTransport: 'convex'`), like web. Only temporary chats, which save
  nothing, stream over the request.
- **Mobile transcript pictures go by key.** The web view gets a picture's place (`lib/transcriptPictures.ts`), never its
  address; the app loads it (`services/transcriptPictureLoader.ts`) and hands back a small copy. Photos are shrunk with
  `shrinkPhoto` before sending, because a message is one record of at most 1 MB.
- **Mobile sends repeat only with a nonce.** Agent and room messages go through `sendAgain` (`lib/sendAgain.ts`) when no answer
  comes back. The server saves a message before it answers, and keeps one message and one reply for each nonce.
- **Mobile models include connected providers.** `ProviderModelsBridge` adds them to `chatModels` from the live connections.
- **Mobile agent replies group tool calls like web.** They use the same `@overlay/chat-core` helpers
  (`buildAssistantVisualSegments`, `planAssistantWorkCollapse`, `summarizeToolGroup`, `workedForLabel`), so
  counts and labels match. Never count raw tool blocks: remote terminal, plan and diff parts share one call key.
- **Mobile pictures and loading.** People and workspaces show their pictures through
  `components/identity/IdentityAvatar.tsx`, which sends the bearer token only to the app's own `/api/` image
  routes. Loading states use `components/ui/Skeleton.tsx` (React Native screens) or
  `components/ui/FormSkeleton.tsx` (SwiftUI forms), not spinners or "Loading…" text.
- **Mobile agent threads** are listed on the agent's page, which the pill in its header opens. Typing `@` lists the thread's agents
  and the other agents of its scope ("Add to this thread"); a picked agent joins before the message goes out. A reply
  from an agent other than the thread's own shows that agent's creature and name above it.
- **Mobile proposals** show the agent’s reason and a slide-to-approve control on editable, unarchived proposals.
  Approval updates the task to Todo with the revision the person saw. The existing assignment flow starts the
  agent and respects scheduled starts. A cancelled gesture leaves the proposal unchanged.
- **Mobile conversations share one design** (owner approved, 2026-12-22): agent threads, DMs, groups, channels and
  personal chats. A pill in the exact center of the header names who you are talking to, with Back on one side and at
  most one button on the other. The pill opens a full page about them (`AgentPage`, `RoomPage`); in a personal chat it
  opens the model picker. `MessageCapsule` is every message bar: a + menu, a field that grows to 150 points, and one
  button that is Speak, Send or Stop. `MessageSheet` is what holding a message opens.
- **Mobile replies are bubbles.** `lib/replyBubbles.ts` splits a reply: short paragraphs are bubbles of their own, and
  from the first table, list or code block (or past four paragraphs or 600 characters) the rest is one wide bubble. The
  split never changes text already shown, so streaming doesn't make bubbles jump.
- **Mobile replies read prices as text.** Pass Markdown through `markdownSource` (`lib/markdownBlocks.ts`), which turns
  on math only where a formula exists. Otherwise "$5 and $10" is set as math.
- **Mobile settings-style pages** are built from `Group` and `GroupRow` (`components/ui/Grouped.tsx`); forms use `AppForm`.
  SwiftUI content sits in `HostedView`. In a sheet, don't set `automaticallyAdjustKeyboardInsets`: it scrolls the focused
  field under the title. `SwipeRow` takes the touch from its row during a swipe, or letting go would open the row.
- **Mobile automations** share web's schedule code (`src/shared/automations/schedule-draft.ts`), so both save the local
  time and the server works out UTC. An agent's automation reports in one of that agent's threads, so link to `/dm/<id>`.
- **Mobile agent tools** come from `src/shared/agents/tool-groups.ts`. Don't copy the list into the app: a stale copy
  removes tools from agents when someone changes a switch.
- **Mobile Markdown colors**: the renderer's defaults suit light pages only. Set every block in `markdownBlockStyles`.
- **Mobile sign-in** renews the access token only when it is about to end, and the start screen retries by itself. The
  server allows 20 renewals per address every 10 minutes, so renewing on each launch locked people out.
- **Mobile Files** shows recent files with previews, then folders, then every file. Hold for the menu; swipe to delete or
  move. A file delete is held in `components/files/pendingDelete.ts` until its toast goes, so Undo is real. Notes open in
  `components/notes/NotePage.tsx`; `noteText.ts` decides if a note is safe in the rich editor, and otherwise it is edited
  as Markdown. It converts a note with its photos set aside, because reading them letter by letter froze the page for
  seconds. A new note is created by its first save, so an empty one leaves nothing behind. Sheets are editable only when their text lives in Overlay, not for uploads. Every file,
  and every photo or file in a message, opens as its own full page (`fileView` in `lib/fileKinds.ts` picks how): photos
  swipe and zoom, PDFs use the local `modules/overlay-pdf` module (Apple's web viewer puts them on gray), CSV files use
  `SheetView`, and other documents use the system viewer. React Native can't make a Blob from bytes, so uploads send the
  bytes themselves (`uploadToR2`).
- **Mobile personal chats** stay in one web view. Page ids stay in the native app; the web view names
  exchanges, and the app accepts only ones it has loaded. CSS `content-visibility` draws only rows near
  the screen but leaves the rest for screen readers. iOS 17 and earlier draw every loaded row. Measure a
  row from its `message-scroller-item`, because what is inside an undrawn row has a size it doesn't have
  on the page. iOS web views don't hold the reader's place, so the transcript does.
- **Mobile Search in thread** (`ThreadSearchSheet`) is in the menu of personal chats, agent threads,
  channels and DMs. Results open the page around a message: `TranscriptList` takes a `target` and centres
  it, and the personal chat's web view starts at the turn. Both highlight it for 2 seconds. A result in a
  reply thread opens that thread, which has no search of its own because a room's search includes it.

## Feature parity

The CLI uses the API client and the same server entry points for hosted work. Native login uses the system credential store. A terminal can approve or deny a pending request or answer a question on a specific run. The CLI lists workspaces, personal and workspace agents, and hosted threads. It sends direct text messages using the same conversation endpoint as web and follows the exact agent turn. Use the web composer for live tab sharing and attachments. The CLI can also list and trigger saved automations. Use `run ID --wait` to follow the dispatched run by ID. A timeout or owner decision returns a pending result without sending a second trigger. Editing agents and automation definitions still uses the app or API.

The local folder and [benchmark](../../benchmarks/harness/README.md) adapters share the production controller and provider preparation. Their storage, access checks, model transport and tool inventory differ from hosted and private desktop execution. Verify those surfaces separately before promoting a harness change.

In the desktop workspace, Command+T starts a thread with the active agent and Command+N opens the new agent dialog. Use Ctrl on Windows. These shortcuts work in the composer and ignore held keys and open dialogs. Browsers may reserve both combinations.

Update the availability table in the root `README.md` when a surface is released or withdrawn.

Mobile can create a workspace (owner decision, 2026-12-18, replacing the 2026-11-27
companion-only rule): Create workspace in the account sheet, and on the screen shown to
someone with no workspace, calls `POST /api/v1/account/workspaces` and switches to the new
workspace. Plans are sold through Apple In-App Purchase (below).

iPhone runs the first-run setup natively (`apps/mobile/app/onboarding.tsx`,
`components/onboarding/OnboardingSetup.tsx`) on the same server session as the web
(`/api/v1/onboarding/session`), so setup started on one surface continues on the other. It
opens when that session is not completed: at launch, and after creating a workspace. Setup is
per person, so someone who already finished or skipped it elsewhere doesn't see it again in a
new workspace; instead the new workspace's page opens with Get started (Choose a plan, Invite
people) until it has a plan and other people. Account → Run setup again resets setup
(`POST /api/v1/onboarding/reset`) and opens it. The phone asks the same questions and drafts the first task; a workspace without
a plan subscribes through `AppStorePlansSheet`, a member asks an admin, and Start later finishes
with the task saved. Steps from older web flows (agents, apps, memories, invitations) and the web story's tour get a
Continue. Finish sends `finish`; Skip calls `POST /api/v1/onboarding/complete`. Once setup is
done, opening `/onboarding` replays the short intro instead. The question rules
and session types live in `@overlay/app-core/onboarding` for both surfaces. Accepting an invitation to an existing workspace is fine.

Work on iPhone has two filters, Needs you and Everything; its Needs you also covers open tasks
assigned to you or that you review (web's separate "Assigned to me"). Owner request, 2026-12-18.
Needs you starts with agents' questions, approvals, proposals and reviews, each answered in place. A waiting agent shows in
both Personal and Workspace, as on the web. An agent's suggested answers fill the message box and never send. Account
holds the theme and haptics; text size has its own page (`/look`).

### Motion on iPhone

Everything that moves uses the springs in `lib/motion.ts` (`MOTION`) and the pieces in `components/motion/`, so new
screens feel like the others. Don't add a one-off animation, `PanResponder` or core `Animated`.

- **Hold** (`HoldMenu`) lifts a message or row with its actions beside it; the finger can slide straight onto one. A
  conversation's row grows into its last messages (`ConversationPeek`), which marks nothing as read.
- **Drag a message right** to reply, or the conversation left to see the times (`MessageRow`). So in a conversation, going
  back starts at the screen's edge (`fullScreenGestureEnabled: false`).
- **Swipe a row** (`SwipeRow`) for its actions. Anything that can be taken back happens at once with Undo in a toast
  (`showToast`) instead of asking first; only what can't be undone asks.
- **Flight**: a row's picture travels to the name at the top of the page it opens (`FlightRow`, `takeOff`, `FlightPage`).
  Navigation itself is always the native stack's.
- **Live lines** (`RollingLine`) say what an agent is doing now. A list follows at most four working threads
  (`useLiveSteps`), because each one loads its messages.
- **Sheets** (`SheetModal` with `SheetGrip`) can be dragged closed. Layers above the app live in `MotionLayers`.

Update this table when a feature lands on, or is removed from, any surface. "Web" means
the desktop app too: it renders the web app, adding only the native rows marked below. The
Chrome side panel also renders the web app (`chrome-extension.md`), so it has every web row
except the desktop-only ones; flows that leave Overlay (checkout, GitHub and Slack installs)
open in a new tab there.

| Feature | Web / Desktop | Mobile | Chrome |
| --- | --- | --- | --- |
| Agents and agent threads | Yes | Yes | Yes |
| Shared Workspace-agent threads: read others' threads, join by replying, leave | Yes | Yes (next build) | Yes |
| Continue a synced thread on your own computer, from another device | Yes | Yes | Yes |
| Chats (personal) | Yes | Yes | Yes |
| Rooms, channels and DMs | Yes | Yes | Yes |
| Personal channels (one person and their agents) | Yes | Yes | Yes |
| Search everywhere: names, and the words inside messages, threads and files, opening at the match; by kind and by Workspace, Personal or both (`convex/search/text.ts`) | Yes | Yes (`useTextSearch.ts`) | Yes |
| Choose where an agent thread works: the cloud or one of your computers, and its folder (`thread-folders.md`) | Yes | Yes (the line above the message box, `useThreadPlace.ts`) | Yes |
| Computers: status, what each allows, cloud computers, take control and hand back | Yes | Yes (Account → Computers, `ComputerPages.tsx`) | Yes |
| Search in thread, including messages that aren't loaded | Yes | Yes | Yes |
| @mention agents into an agent thread | Yes | Yes | Yes |
| Temporary agents and Keep as agent | Yes | Yes (Assignments) | Yes |
| Tasks that continue in a thread or start on an email (shown on the task) | Yes | Yes | Yes |
| Work (tasks): list, board you can drag, timeline, reviewer, checklist, subtasks, related files, waiting on other tasks, work between agents | Yes | Yes | Yes. A task has no field for why it is blocked; the iPhone app saves the reason as a `Blocked: …` comment |
| Tasks an agent suggested, shown under its reply | Yes | Yes | Yes |
| Files, notes and memories | Yes | Yes | Yes |
| Files: tiles or list, filters, several files or a folder uploaded at once, move, archive or delete several, storage left | Yes | Yes | Yes |
| Edit text, Markdown, HTML and CSV files. Saving an uploaded one replaces its original | Yes | Yes (`TextEditor.tsx`, `SheetView`) | Yes |
| Notes: tables, equations, code, highlights; ask an agent for changes and keep or undo each; copy or save as PDF, Word or Markdown | Yes | Yes. The page draws tables, equations and code as pictures you tap to edit (`noteText.ts`, `BlockSheet.tsx`), because the phone's editor would drop them; changes come from the note's own chat (`noteAssistant.ts`) | Yes |
| Automations | Yes | Yes | Yes |
| Extensions / tools and MCP | Yes | Yes (Tools) | Yes |
| One chat's model, thinking and tools; copy it all or save it as PDF, Word, Markdown or JSON; turn its public link on and off (`src/shared/export`; the iPhone makes PDF and Word files in a hidden web view, `DocumentMaker.dom.tsx`) | Yes | Yes (tap the chat's name) | Yes |
| In your own chats: several photos in a message, messages that wait for the running reply, another version of a reply, branch from a message, delete a question with its answer, suggested next questions | Yes | Yes (hold your message or tap ⋯ under a reply; hold Send to wait; five photos at most) | Yes |
| Mention a teammate in your own chat: the message starts a chat with them, and yours stays private | Yes (direct message or private channel) | Yes (direct message) | Yes |
| Workspace and Personal modes | Yes | Yes | Yes |
| Voice input | No | Yes | No |
| Push notifications while closed (mentions, DMs, approvals) | No | Yes (`mobile-push.md`) | No |
| Steer a running reply (Enter; iPhone: tap Send) and queue for after it (Cmd/Ctrl+Enter; iPhone: hold Send). Waiting messages can be edited, reordered, sent now or removed, and stay after leaving the chat | Yes | Yes | Yes |
| Agent questions, tool approvals and tasks to review answered from a card without leaving the page | Yes; on Mac Desktop it floats over every app with a menu-bar count | Yes (Needs you) | Yes |
| Attach the current browser tab ("Add this page") | No | No | Yes |
| Share the current tab's title and address with an agent | No | No | Yes (after the person agrees; chip in the message box; own chats and one-to-one agent threads) |
| Agents use this browser | Their runs can use the person's connected Chrome | Their runs can use the person's connected Chrome | Yes, once they agree in the side panel (off switch in Settings → Browser), including the tab the person is on, screenshots, drag and drop and uploads; no downloads, console or network yet |
| This computer, private threads, Desktop's first-run setup | Desktop only | No | Start and resume private threads with Desktop connected. Setup stays in Desktop. |
| Chats and automations on this computer, with your own AI | Desktop only. A browser shows such an automation's settings and runs | No | No |
| Agents use Mac apps through the accessibility tree (`computer_ui`) | Runs started anywhere can use a connected Mac; Desktop holds the permissions and ships agent-desktop | Runs started here can use a connected Mac | Runs started here can use a connected Mac |
| Local (command) MCP servers in private threads; importing other AI tools' settings and coding chats | Desktop only | No | No |
| Connections: Slack, GitHub, other AI apps, outside agents, model accounts and keys | Yes | Yes (`components/connections/`). Slack and GitHub open a browser and come back through `/auth/native/connected` | Yes |
| Archived: chats, threads, agents, files, tasks, skills, apps and automations, restored from one page | Yes | Yes (`useArchived.ts`) | Yes |
| Chats imported from ChatGPT, Claude and Gemini exports (`chat-import.md`) | Yes: Settings → Import and Chats → Imported | Yes: More settings → Bring in chats | Yes, as on the web |
| Create a workspace | Yes | Yes | Yes |
| First-run setup conversation, plans and checkout | Yes | Yes, native; plans through Apple In-App Purchase | Yes (checkout in a new tab) |

The iPhone app asks each account for permission before anything can reach an outside AI provider (App Review guideline 5.1.2(i)): `SessionGate` shows `AiConsentScreen` after sign-in, and the answer is saved on the device (`services/aiConsentService.ts`). Raise its version when the data sent or the companies named change.

The iPhone app sells the Personal and Teams plans through Apple In-App Purchase (Settings → Billing, Workspace → Billing, and the premium-model prompt), never web checkout or a link to it (App Review guideline 3.1.1). A workspace billed on the web shows its plan with no purchase or link; one billed by Apple hides web checkout, the portal and top-ups on the web. Without Teams the iPhone app hides the Workspace | Personal switch and works in Personal mode, as on the web.

Web and all three desktop shells share note rehydration, PDF rendering and the Archived panel. Reopening a note prefers its current editor draft or saved snapshot. PDF rendering uses an isolated print document so theme colors cannot break canvas conversion. The host document keeps the html2canvas font measurement image inline during export so the final line fits.

Hosted and private CLI questions use the bridge protocol’s question decoder and answer formatter. The terminal accepts numbered choices, labels, optional skips and custom answers where allowed.

The native CLI uses the same automation creation and update APIs as the web app. An explicit enabled flag on schedule creation prevents accidental activation. Protected previews use an origin-bound deployment cookie independently of the app session, including private model and tool requests.
