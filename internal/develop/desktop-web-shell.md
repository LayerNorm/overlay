# Desktop web shell

Desktop and the terminal share private turn access and renewal through `@overlay/desktop-bridge/private-threads-access`. Each supplies its own trusted origin and signed-in transport. Desktop retains its own thread database and browser integration.

The Windows x64 and Debian/Ubuntu amd64 apps do what the Mac app does, except screen and app control, the floating question window and the Chrome extension's link to private threads (`platform-support.ts`). Windows uses per-user NSIS installation and Linux uses a DEB with a desktop protocol handler. Linux requires an unlocked secret store. Each installer bundles the Agent Host with that system's Node.js (`scripts/build-agent-host-bundle.mjs`; `--from-source` uses this checkout's host, for trying changes only). On those two the host also trusts the computer's own certificates (`NODE_USE_SYSTEM_CA`), as the window does; on a Mac it uses only the built-in list. `e2e/this-computer.e2e.ts` drives a thread, a local MCP server and an import, and CI runs it against the installed app. Windows builds are unsigned, which only affects the warning on first install; updates are checked by their SHA-512 from the release's feed. Installing an update is silent on Windows (`quitAndInstall(true, true)`), because the installer is otherwise a wizard that waits for clicks; Linux asks for the person's password. Both reopen the app. On a Mac the updater closes every window before `before-quit`, so a window that refuses to close must stop refusing on `before-quit-for-update`; otherwise the app never restarts (0.13.1 and older, and 0.14.0 and 0.14.1 once the question card has been shown). Previews up to `0.13.1-preview.1` have updates off, so people on one install the next version by hand once.

The desktop loads the current server's `/app` in an Electron window, which opens the first page in the person's sidebar, or Agents (apps up to 0.7.1 open `/app/work`).
Web owns routes, chat/agent execution, uploads, billing and authentication. Native
code owns only OS integrations. There is no desktop chat pipeline or provider SDK.

The shared recovery screen reloads the current document in Electron or the browser. It preserves the address and leaves the desktop process running.

## Chrome on the same Mac

A packaged app with local MCP support registers a user-scoped Native Messaging host for the Overlay
extension while running. Development builds opt in with `OVERLAY_CHROME_LOCAL_DEV=1`. The launcher
uses bundled Node and a private Unix socket. Desktop validates thread inputs with the same schemas
as Electron IPC and limits the panel to thread operations, model availability and the system folder
picker. The panel gets no key writes, general desktop bridge, settings or session tokens.
The web app checks `chromeLocal` before sending the browser grant to a new Desktop.

## Contract and trust boundary

The transcript handles link choices first. If a file or output content URL reaches top-level navigation or a redirect, the shell opens it externally to preserve the workspace. Normal workspace routes still navigate in place.

`packages/overlay-desktop-bridge` defines v1 schemas, result/event types,
`getDesktopBridge()` and `openExternal()`. It is the one copy: `apps/desktop` links
it as `@overlay/desktop-bridge` (`file:../../packages/overlay-desktop-bridge`), bundles
it into main and preload, and resolves its `zod` from the desktop's own dependencies.
A contract change and the desktop code that uses it land in the same commit. App-shell runtime callers load the package through
`src/components/desktop/desktop-bridge-loader.ts`, which imports it when
`window.overlayDesktop` exists, so ordinary browser shell traffic does not load
the shell's bridge contract or zod schemas. This guarantee covers app-shell
imports, not route-specific settings code; type-only imports are fine anywhere.
To add a method, define its input schema and typed result, implement it in the
native router, gate callers on its advertised capability, and test both sides.
Additive v1 methods must preserve existing method semantics.

Only the pinned server origin's top frame receives `window.overlayDesktop`.
Main checks both the registered WebContents and the sender frame on every call,
rejects unknown methods/extra arguments, validates inputs and bounds concurrent
calls. Remote windows have sandbox/context isolation/web security enabled, no Node
integration, a dedicated preload and the shared `persist:overlay` cookie partition.
The preload builds as one self-contained sandbox-compatible bundle.
Default-session native pages have no remote bridge. Permission checks deny unknown
origins, frames and permissions. External URLs allow HTTP(S)/mailto only. Same-origin
SSO navigations use the PKCE browser handoff; no third-party auth host loads in a
privileged desktop window. No CSP relaxation or injected layout CSS is needed.

## Authentication and native features

The web window owns its normal httpOnly cookie session. Main redeems transfer links
by attaching the pending PKCE verifier to `/auth/desktop/complete`; it neither stores
nor refreshes a second WorkOS session. Old encrypted native credentials are cleared
on upgrade. Native server calls use the window partition's authenticated fetch. Account sign-out
and session loss notify native cleanup through AuthContext too, so leaving the
workspace shell cannot keep a host or microphone active.
The sidebar's direct sign-out action also awaits the bounded native cleanup
before deleting its web session and navigating away.
Agent Host starts verify the actual server session; sign-out
stops the host and clears the badge.
Signed out, the main window shows the desktop home at `/auth/desktop`, never the
website: every sign-out (AuthContext and the sidebar) navigates to `signedOutHomePath()`, which is there when `window.overlayDesktop` exists, `DesktopProvider`
sends a signed-out window there instead of the guest app, and the
proxy redirects a signed-out `/w/…` or `/app…` request from the app's user agent
(`Overlay/<v> … Electron/<v>`) there instead of to `/auth/sign-in` or the guest app, and
`/api/auth/landing` does the same for an expired session. The server redirect is what a
relaunch relies on: the client redirect alone lost a race with `/app` → `/app/agents`. The user agent only
picks the page; it grants nothing. The home is the same on first launch and after sign-out:
the landing page's agents around the Overlay mark, "Welcome to Overlay", and **Create
account** above **Sign in**, both calling `auth.signIn`, which opens the browser handoff. "Create an account" passes `signUp` when the app advertises `authSignUp`
(older apps reject unknown options); the app adds `sign_up=1` to the `/account` handoff and
the proxy sends a signed-out browser to `/auth/sign-up` with the same return path. Once the
browser hands the session back, the tab shows "You're signed in" instead of the Account
page. The home shows a waiting state with "Open browser again" until the transfer
link replaces the page. Opened in a plain browser, or by an app without the `auth`
capability, it goes to `/auth/sign-in`; with a live session it opens `/app`.
The app shell publishes its background as `<meta name="theme-color">` (normalized
to `#rrggbb`). The desktop main window listens for `did-change-theme-color` and sets
`nativeTheme.themeSource` to light or dark from it, so the window frame follows the
app theme rather than the macOS appearance; without the tag it falls back to system.

`DesktopProvider` negotiates the handshake and marks the root `data-desktop`.
Regular browsers do not receive Desktop settings. Composers are identical on web and
desktop: there is no composer microphone or screenshot button.
Titlebar CSS reserves traffic-light space and makes interactive header children
non-draggable.

Settings → Desktop (Lucide `Laptop` in the settings sidebar) groups its controls into This computer, Model keys,
MCP servers and About sections.
This computer (bridge capability `localComputer`) lets agent threads run on the computer
the app is open on; `internal/develop/thread-folders.md` has the product rules. Connecting takes no code: the web
app creates an enrollment, starts the embedded host with `agentHost.start({localTools: true})` and no harness,
matches the phrase the host printed (`localComputer.status`) to its pending enrollment and approves it for the
work folder `~/Overlay Files`, which the app creates. `localComputer.status` also reports the computer's own
name, the environment it connected as (read from the host's `config.json`) and the work folder, so the web app
knows which threads are this computer's. `localComputer.chooseFolder` opens the system's folder dialog and
returns the chosen path; the web app adds it to the computer's approved folders. The same code
(`src/components/desktop/this-computer.ts`) serves the thread controls and the Settings section.
`localComputer.requestPermission` shows the macOS prompt and opens the Screen Recording or Accessibility pane;
the host's access is this app's permission. The switch (`localComputer.setKeepAvailable`) restarts the saved
local-tools host from its `config.json` at launch once the session is verified; sign-out turns it off and stops
the host. Unpackaged builds may set `OVERLAY_DESKTOP_DEV_HOST_PACKAGE` to a packed host tarball for QA; packaged
builds always use the pin.
Private threads (bridge capability `localThreads`) run a thread's agent on this computer with
the person's own model keys or, in a paid workspace (bridge capability `modelRelay`), through Overlay's servers on the
agent's provider connection or Overlay's metered models. The app starts the bundled host as
`overlay-agent-host private` over Node.js IPC, keeps keys in the keychain, hands the host only what one run needs, and
relays the reply stream as `localThreads.chunk` events. With `localThreadPages`, threads are read in pages and a send
carries only what is new; the app offers it only when the bundled host does, and still answers the older calls. Settings → Desktop has a Model keys section; subscriptions are
connected once, in Settings → Providers. With `threadMoves` (bundled host `overlay-private-thread-moves`), a started
cloud thread can move to this computer: `localThreads.create` takes `continues`, and the app reads the earlier messages
itself from `/api/v1/private-threads/earlier`. `internal/develop/private-threads.md` has the contract and rules.

Desktop first-run setup uses the existing `desktopSetup` flag from `GET /api/v1/onboarding/session` for a new account
with only its own personal workspace. An unfinished team setup can resume on the same Mac in that team while the
account still has no session and has not completed onboarding. Existing sessions keep their original route.

The Connect your AI step offers the same subscriptions and online provider keys as Settings. Local model keys
stay in Keychain. Provider requests target the chosen workspace, since creating a team can change the active
workspace before the page reloads. Sharing requires workspace scope and explicit selection.
Plan selection uses `POST /api/v1/onboarding/complete` and returns to `/app` without creating a conversation or task.
Paid plans open checkout in the browser. Only billing confirmation grants paid access.

`localSetup.scan` lists Claude Code, Codex, Claude Desktop, Cursor and Gemini CLI instructions, skills, subagents and
MCP servers by name, plus model keys in the login shell (variable and last four characters).
`localSetup.import` reads the ticked items again in the main process and adds them through Overlay's own API with the
app's session (memories, personal skills, creator-only agents, personal MCP servers); contents, header tokens and keys
never reach the page. `localSetup.useShellKey` checks a shell key and keeps it in the keychain. Local (command) MCP
servers import onto this computer, not the workspace, when the bundled host runs them (capability `localMcp`,
`private-threads.md`); older apps list them as coming later. Each import request's idempotency key is a hash of what it
sends, so retries never duplicate, and the app records what it imported per workspace (`local-setup-imports.json`):
`localSetup.scan({ workspaceId })` marks items already imported with the same contents, and importing them again sends
nothing. An edited file is offered again and imports as a new item. Settings → Import (desktop only, section `import`
from `desktopSettingsSections`) runs the same scan and import with the same list (`LocalSetupList`,
`src/components/desktop/`). Unpackaged builds may set `OVERLAY_DESKTOP_DEV_SETUP_HOME` to scan a fixture
folder for QA. Desktop `src/main/services/local-setup*.ts`;
`internal/plans/DESKTOP_ONBOARDING_PLAN.md` has the plan.
The Agent host row shows its state and keeps the harness, connection code and Start controls in the
same row, with the log behind Show log. Agent enrollment starts the local host from
the existing Agents connection flow. Notifications use the existing activity feed;
desktop keeps its subscription active while hidden and applies the native badge.
Notification delivery reports native permission
failures through the bridge. macOS notification acceptance must use the signed
Overlay bundle, since development Electron has a separate notification identity.
Desktop settings includes a test-notification action and surfaces its permission
error so a missing macOS alert is diagnosable. Native retains up to 50 delivered
notification objects until interaction, closes them on sign-out/quit and restores
a minimized main window before click routing.

Downloaded updates install only after
an explicit restart action and stable increasing-version validation.

## The question card over every app

On Mac, the `attention` capability puts the question and review card (see
"Questions and reviews come to the person" in `interface-design.md`) over every
app. `attention-panel.ts` owns one frameless, transparent, always-on-top `panel`
window at `/app/attention`, in the bottom-right of the screen under
the pointer and on every Space. It appears with `showInactive()`, so it never
takes focus from what the person is typing; clicking into it focuses it.

The main window's `NeedsYouHost` watches the live list. It sets the menu-bar
count (`attention.setCount`; a Tray ring with the number, gone at zero) and calls
`attention.show` only when something new arrives. The card window's page renders
only the card on a clear background, sizes the window to it (`attention.fit`) and
hides it (`attention.hide`) once nothing is left to show. Opening a thread or task
from the card (`attention.open`, `/app` routes only) brings the main window
forward on that route and leaves the card where it is. Clicking the menu-bar
count shows the card again with cards closed for later (`attention.reopen`).
The card's page never follows `notifications.click`; only the main window
navigates. Sign-out closes the window and removes the count. Windows and Linux
keep the in-app card.

## Local data and feature decisions

The first web-shell launch exports the old file-origin transcripts and allowed
native preferences to a private local folder, retains recordings, knowledge files
and migration journals, and presents a one-time notice. Closing the temporary
export window before the main window exists must not quit the app. No local content is uploaded
or deleted implicitly. Desktop settings opens the preserved-data folder.

The duplicate desktop-controlled browser, local terminal/runtime, local knowledge
sync and independent voice-agent pipeline are retired. Web Files, connected Agent
Hosts and cloud Computer surfaces own those product flows. System-wide dictation, its
local speech models and the floating chat and notes panels were removed on 2026-12-21 by
the owner's decision; the app no longer asks for the microphone, and models or recordings
already on disk are left in place. Old browser bookmarks,
chat-tab state and assistant preferences remain in the old store but are unused.
Self-hosted origin selection remains through the verified server-profile config;
startup opens Work. No new arbitrary-origin picker is exposed remotely.
Register the main window's visibility listener before starting navigation so a
fast initial render cannot leave the launched app hidden.

## Verification and release

The chat/files/knowledge CI boundaries retain canonical web renderer checks and
share a native-shell guard (`scripts/ci/desktop-web-shell-boundary.mjs`): duplicate
desktop renderers/provider clients remain retired, the desktop must link the shared
bridge package rather than keep a copy, and its Agent Host pin must match web enrollment or trail it by one release. The
host is published from main only after the release that bumps it merges, and desktop CI installs the pin from npm, so a
host release goes: merge the bump (web enrollment moves), run `publish-agent-host.yml`, then move the desktop pin and
`agent-host-bundle/package-lock.json` in the next change.

Run bridge package tests, web type/lint checks and desktop `bun run test`, `bun run
build`, `bun run check:no-provider-sdks`, and `bun run test:e2e`. Electron Playwright
uses throwaway profiles. The macOS `Desktop app` workflow (`.github/workflows/desktop.yml`)
runs the Electron boundary fixture and unsigned packaging whenever `apps/desktop/**` or the
bridge package changes; `Desktop release` signs and notarizes the Mac app, builds and tests the Windows and Linux installers, and publishes
`desktop-v<version>` releases to this repository, which the updater reads; heavy compilation and exhaustive tests belong in
CI when laptop responsiveness is a concern. Run local checks sequentially. Its boundary fixture tests the actual sandboxed preload,
invalid calls and frame/origin isolation.
The configured-server test exercises signed-out web rendering and the PKCE handoff;
it does not substitute for real-provider sign-in.

Acceptance also requires rendered web/desktop QA of chat streaming, agents, file
attachments and titlebar interaction; real browser Google sign-in,
restart persistence, notifications, Agent Host start/stop,
offline retry and an upgrade profile. Run a signed/notarized artifact on a clean Mac
and an existing install before binary publication. Desktop's existing release gates,
protected environments and publish freeze stay in force until their recorded
acceptance is complete. A successful source build is not signed-release acceptance.

Protected Preview hosting-auth files and the CLI `--hosting-auth-file` option were
specific to the retired managed-runtime launcher. Do not create or distribute them.
Agent Host connects only with its user-owned enrollment credential and signed requests.

Release builds embed only the configured public crash-reporting DSN. The native
crash-reporting toggle is opt-in, stored per device and checked again before each
event is sent; diagnostics controls are omitted when the build has no DSN.

Signing CI uses an ephemeral keychain with a random password distinct from the
certificate password and removes both its certificate file and keychain. Account
handoffs must never log their one-time transfer links.

Agent smoke acceptance covers the web-owned execution path too. When admission
falls back from a configured model, the native harness candidate chain must begin
with that admitted model and exclude candidates already rejected by admission.

The desktop clean-clone workflow also tests a real throwaway legacy file-origin
profile.
For an unpublished Agent Host, dispatch BYO Agent Host compatibility with
`candidate_artifacts=true`. CI install-smokes and packs the exact source revision;
use that candidate only in an isolated QA profile/workspace and record its SHA.
This verifies the native lifecycle before package publication without changing
the production rollout or the public package pin.

The bridge's `capture.screenshot` method has no web caller.

Agent reply acceptance includes answer-only milestones. Their empty evidence-tool
arrays are normalized to omission before persistence; action milestones retain
the required execution-evidence checks.

Desktop settings subscribes to native host/update events and
rejects older status reads that arrive after an event.

Reply notifications capture their workspace and chat view when a stream starts.
Scope is retained from canonical chat paths even without a view query.
First replies wait for the persisted conversation ID; temporary replies do not
produce saved-chat links. A later workspace switch cannot retarget a notification.

The desktop onboarding provider list renders the choices supplied by the setup step. Keep selection, scope and expansion state in the step so switching between subscriptions and API keys preserves them.

The browser handoff offers fresh sign-in when desktop link creation returns 401 or 409. The return path keeps the original PKCE challenge. Only the explicit sign-in action forces a fresh browser session.

Windows shows unread notifications with a taskbar overlay and clears it on sign-out. macOS and supported Linux desktops use the system badge count. Diagnostics controls require a configured crash reporting destination.
