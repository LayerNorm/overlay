# Mockup reference rules

New mockups always go in this folder, without asking. Use the gitignored root
`artifacts/` folder only when the owner explicitly asks for it.

## The canonical app mockup

`built/overlay-app.html` is the whole web app in one file. Build it first; built
pages are about 16 MB each, so `built/` is gitignored and only the source is
committed:

```sh
node internal/plans/mockups/overlay-app/build.mjs
```

It is not a redrawing. [overlay-app/](overlay-app/) bundles the real production
provider tree, `AppShellSidebar`, the curved/framed main surface, the right
details panel and every route page, and replaces only the backend. Convex
queries and the app's own `/api` routes answer from `overlay-app/fixtures/`, so
the file opens straight from disk with sample data and makes no network requests.

Use the app's own navigation to reach every surface. The app path lives in the
hash, for example `overlay-app.html#/w/northwind/workspace/work?view=board`. Add
`?theme=dark` before the hash for dark mode. Narrow windows get the production
mobile drawer.

Rebuild after production UI changes. `MOCKUP_MINIFY=0` keeps the output readable
and `MOCKUP_DEV=1` uses React's development build. A query or route without a
fixture logs `[mockup] no fixture for …` in the console; add it to `fixtures/`.

`build.mjs` bundles `entry.tsx` with esbuild, compiles `src/app/globals.css` with
Tailwind and inlines public assets. `shims/` stand in for `next/*` and
`convex/react`. Production components and styles are the source of truth; the
fixture data and simulated mutations are not a production contract.

## README screenshots

The root README's screenshots come from this mockup, so they show the production
UI with sample data. After a visible redesign, rebuild the mockup, retake them in
both themes and look at each one before committing:

```sh
node internal/plans/mockups/overlay-app/build.mjs
node internal/plans/mockups/overlay-app/readme-shots.mjs
```

They are saved in `docs/assets/readme/`. Leave out screens that name a model, and
never use real customer or workspace data.

## Making a feature mockup

A new feature mockup is one standalone `.html` file in this folder. Open the
canonical mockup with your agent’s Chrome extension (see `AGENTS.md`) and copy its shell, navigation, framing,
spacing, typography and light/dark tokens; change only the proposed feature.
Compare desktop and narrow layouts in both themes before sharing. The
`overlay-app/features/` patch bundles below are older mockups; don't start new
ones that way.

Open the built file with no address in a fresh browser and reach every screen by
clicking, in Workspace and Personal. Links straight to a screen hide broken
navigation. The mockup should open on what it is meant to show.

Keep the 60px primary icon rail, resizable contextual panel (272px default), scope/title/search/add controls, nested agents and threads, framed main surface, and separately framed right panel. Never invent a single-sidebar shell or put agents/threads in tabs above the workspace. Preserve production typography, semantic light/dark colors, spacing, breadcrumbs, and shared UI primitives; change only the proposed feature. At narrow widths use sidebar/drawer navigation. Render-check both themes and desktop/narrow layouts before sharing. Retained branding, onboarding, and component previews are not shell references. This mockup rule does not remove the production UnifiedSidebar setting.

When the proposal belongs inside a production component, put it in
`overlay-app/features/<name>/`. Its `feature.mjs` names the output file and lists
exact text patches applied at bundle time. Production files are not edited, and a
patch whose text no longer appears exactly once stops the build.

```sh
MOCKUP_FEATURE=<name> node internal/plans/mockups/overlay-app/build.mjs
```

Commit the feature's source, never its built page. CI rejects HTML over 1 MB in any
commit. To share a mockup, send the
built file or publish it.

## What else lives here

Delete a mockup when its feature ships; git history keeps it. Add new ones here.

- `overlay-app/features/local-and-cloud`: the shipped Local and Cloud controls
  with sample data, kept for visual QA (`internal/develop/thread-folders.md`).
- `overlay-app/features/private-thread`: the shipped private thread, its agent panel
  and approvals with sample data and a slow reply, kept for visual QA
  (`internal/develop/private-threads.md`).
- `overlay-app/features/local-cloud-continuity`: the original project handoff and
  delegation design. `LOCAL_CLOUD_CONTINUITY_PLAN.md` still has delegation open.
  Its composer patch no longer matches production, so update it before building.
- `files-on-computers-architecture.html`: the `/overlay` mount design, which is
  still to be built (`todos.md`).
- `paid-first.*` and `build-paid-first.mjs`: the onboarding design for
  `PAID_FIRST_EXECUTION_PLAN.md`. Delete them when that plan completes.
- `desktop-onboarding.*`, `desktop-signed-out-home.html` and
  `build-desktop-onboarding.mjs`: `DESKTOP_ONBOARDING_PLAN.md`. Delete them once
  it is accepted in a released desktop app. The builder reads the signed-out page.
- `onboarding-by-surface.html`: onboarding on web, desktop, iPhone and Chrome. **Proposed**:
  newcomers get an animated story told by Overlay and returning people choose a workspace. The web
  story is built from it (`ONBOARDING_STORY_PLAN.md`); desktop and iPhone follow. **Today** is how it
  worked on main as of 19 December 2026. Delete it once every surface matches.
- `desktop-first-run.*`: the desktop first run as it works today, from the signed-out home through
  browser sign-up and setup to the first task, with notes on its rough edges. Built by
  `build-desktop-onboarding.mjs`; delete it with the desktop onboarding mockups.
- `computer-use-modes.html`: the cursor, status pill and full-control border for computer use. Built, and deleted when it ships.
- `chrome-extension.html` and `overlay-app/features/chrome-extension`: the Chrome
  extension design for `CHROME_EXTENSION_PARITY_PLAN.md`. Build the feature first;
  the page frames the result. Downloads are still to be built. Delete both when
  the plan completes.
- `agent-swarm.*` and `build-agent-swarm.cjs`: the agent swarm design for
  `AGENT_SWARM_PLAN.md` (the Chief handing work out, agents joining a thread by
  @mention, temporary agents and follow-up tasks). Delete them when the plan completes.
- `steer-and-ask.*` and `build-steer-and-ask.cjs`: Enter steers a running reply and Cmd/Ctrl+Enter queues; a
  steered message goes straight into the thread and starts a new reply. Agent questions and finished tasks come to
  you as one card in the app and floating over other apps on the Mac. Delete them when the feature ships.
- `landing-self-driving-companies.html`: an earlier landing page, kept as the
  base for new landing page mockups.
- Brand source: `build-aligned-brand.py` generates `aligned-brand.*`,
  `overlay-brand-approved/` and the production `ApprovedBrand.tsx`;
  `export-brand-pngs.cjs` exports the raster assets. These are production
  source, not mockups.
