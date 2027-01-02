# This Mac: the user's own computer as an Overlay Computer

The CLI can use a folder directly without registering a connected computer. Use `overlay local` for direct provider experiments and `overlay private` for saved agents with local history and server-authorized tools. Approved shell commands run as the OS user.

Overlay runs only its own agent harness. A user can connect their own machine
(Settings → Desktop → This Mac, or a one-copy command) so Overlay agents can use
its shell, files, terminal sessions, screen, input and an Overlay Chrome profile.
The agent loop, model calls and subscriptions stay in Overlay; only tool
execution runs on the machine. There is no third-party harness and no ACP.

## Pieces

| Piece | Where |
| --- | --- |
| Agent Host (local tools only) | `packages/overlay-agent-host` (`@layernorm/overlay-agent-host`) |
| Host contract | `packages/overlay-agent-bridge-protocol` (enrollment, signed requests, capabilities, local tools) |
| Enrollment, credentials, heartbeat, folders, revoke | `src/server/agents/ConnectedAgentControlPlaneService.ts`, `convex/agents/environmentControlPlane.ts` |
| Tool calls | `src/server/computers/local/LocalComputerService.ts`, `convex/agents/localToolCalls.ts`, routes under `agent-environments/[environmentId]/local-tool-calls` |
| Computer tools on the Mac | `src/server/computers/local/LocalHostSandboxInstance.ts`, `computerInstanceFor` in `src/server/tools/tools/overlay-executes.ts` |
| Desktop | Settings → Desktop → This Mac (`DesktopLocalComputerSettings.tsx`), desktop bridge `agentHost.*` / `localComputer.*` |
| Settings → Computers | `YourComputers.tsx` (on/off, remove, Chrome, folders, automation agents) beside the cloud computers; `convex/agents/computers.ts` (owner-only `setPaused`, `setAutomationAgents`, `remove`) |
| One entry per computer | `src/shared/agents/your-computers.ts` (`groupComputers`), `ThisComputerLink.tsx` (reconnect, presence, matching Chrome) |
| Asking first | `askBeforeFirstComputerUse` (agents) and `askBeforeComputerInChat` (a person's own chat with Overlay, from `prepareActTooling`) in `src/server/agents/ask-before-computer.ts`; `agents/threadWork:allowComputerByServer` |

## Enrollment and trust

A workspace owner or admin creates a ten-minute, single-use code. The host proves
possession of its Ed25519 device key, shows a three-word verification phrase and
waits; the person approves the machine and the folders it may use. The desktop
matches the phrase its host printed to the pending enrollment, so the user only
picks folders. Later host requests carry a 15-minute bearer credential plus a
signature over method, path and query, body hash, timestamp, nonce and credential
hash; rotation can keep or narrow scopes, never add one. A host whose credential expired while the Mac slept may still renew it through `credentials/refresh` for 30 days after expiry, with the same device signature and single-use nonce; renewing revokes the old credential, and no other route accepts an expired one. Credential scopes:
heartbeat, capabilities, `commands:poll` (local tool long-poll),
`events:write` (local tool results) and credential refresh. Revoking a machine
revokes its credentials. Connecting a machine follows the Computers feature
(`features.computers`); there are no separate flags.

The workspace's computer limit (one for free workspaces) counts pending, offline
and online machines. At the limit, creating a code first revokes the requester's
own offline local machines (judged by when they were last heard from, since a host
that just disappears stays stored as `online`), longest unseen first, as many as
needed, so a reinstall or new laptop is never
stuck behind an old entry. Online machines and other members' machines are never
revoked; if that isn't enough, the request fails with `environment_limit_reached`.

## Local tools

- **Capability.** The host advertises `localTools` (`version: 1`, `os`,
  `features`, `homeDirectory`) at enrollment and on refresh. Hosts without it
  are refused.
- **Delivery.** `GET local-tool-calls` long-polls up to 20 s; `POST
  local-tool-calls/{callId}/result` answers. `agentLocalToolCalls` rows are at
  most once: claimed before running, expired (not delivered) after their
  deadline, answered once; the waiting server expires them on timeout. Rows are
  deleted after an hour.
- **Who can use it.** Only the person who approved the machine, while it is
  online and they remain an active workspace member. Automations never use a
  local machine, with one gap: see "Who may start it" below.
- **Tools.** `LocalHostSandboxInstance` presents the machine through the sandbox
  interface, so every `computer_*` tool runs unchanged; desktop and terminal
  commands go to the host's native driver instead of the cloud Python driver.
  `readFilePart` returns a file's first 512 KB and its full size. `readFile`
  refuses larger files, so part of a file is never treated as all of it.
- **Host features.** Edits need `file_replace`, typed input needs
  `terminal_input` and choosing how much output to return needs `exec_output`, browser
  debugging needs `browser_debug`, `computer_use` needs `computer_use`; the server checks before sending anything. The server
  rejects all of a host's local tools if it reports an unknown feature. New
  names must be live on production web before a host reports them, and must
  stay accepted, including after a rollback.
- **Search tools and `AI_AGENT`** (`search-tools.ts`). The host started by the CLI or Overlay Desktop downloads the
  pinned `rg` and `fd` release builds for macOS or Linux (arm64, x64) or Windows (x64) into `tools/` in its state folder, checks each
  archive's SHA-256, keeps only the binaries and their licenses, and adds the folder to the end of PATH for
  `computer_exec` and `computer_terminal`. The first command after a start waits at most 15 seconds for it; a failure
  is retried after 10 minutes, and `OVERLAY_AGENT_HOST_SKIP_TOOL_DOWNLOAD=1` turns the download off. Agent commands
  also get `AI_AGENT=overlay`. `doctor` reports the versions.
- **Windows** (`local-shell.ts`). Commands run in Windows PowerShell 5.1, which every install has. The command goes in a
  temporary file that a short loader runs as a script block, so quoting, the command-line length limit and the script
  execution policy don't get in the way. There are no signals or process groups: stopping ends the process tree with
  `taskkill`. Terminal sessions end with the host and take no typed input, so `terminal_input` isn't advertised. Agents
  are told which shell they have. The server sends PowerShell versions of its folder scripts when `capability.os` is
  `win32` (`folder-copy.ts`), and paths go through `src/shared/agents/local-paths.ts`. Network paths (`\\server`) are
  refused, because only asking for one sends the person's sign-in to that server.
- **File locks.** Edits and whole-file writes in one Agent Host share a lock
  per real file (`keyed-lock.ts`), across synced and private threads.
  Each tool takes an optional `target` (`cloud` or `local`); without it a bound
  cloud Computer wins and the Mac is the fallback. An agent thread set to run on
  one of the person's Macs sends tools to that Mac by default and never falls back
  to another (`localEnvironmentId`; `internal/develop/thread-folders.md`).
- **Several Macs.** A person can connect any number of Macs. Without a thread
  choice, `local` means the one seen most recently. Each Mac stays personal: a
  workspace agent never uses a teammate's Mac. Approvals, risky-click
  confirmation and tool rows match cloud Computers. Cloud gateway credentials
  are never sent to the machine.
- **Host executor** (`packages/overlay-agent-host/src/local-tools*.ts`). Shell
  commands run in the user's login shell inside approved folders; paths are
  resolved through symlinks before the folder check. Terminal sessions mirror
  the cloud driver (ids, eight-session limit, output limits). The browser is a dedicated Overlay
  Chrome profile on loopback DevTools, never the user's everyday profile.
- **Apps on a Mac** (`computer_use`, feature `computer_use`). Overlay's own helper, a small Swift program
  (`packages/overlay-agent-host/native`), runs for as long as the host does and answers JSON lines. It reads controls,
  takes pictures, sends input and draws the cursor. `computer-use.ts` decides what to do with it. It replaced
  agent-desktop and the screenshot, input and accessibility tools, which each worked differently.
  - **Lists of actions.** A call does up to 20 actions in order, stops at the first that fails, and answers with what
    the window shows, so agents don't spend turns looking. Later answers hold only what changed. Refs last as long as
    the control does. A name waits for a control that is about to appear, including in a window that is only opening.
  - **Background first.** Controls are used through accessibility; where that isn't enough, input goes to that one app,
    which is told it is active for that moment. The person's pointer and front app don't change. It works for covered
    windows, windows on other desktops and pages in Chromium.
  - **Full control.** If an app ignores two inputs in a row, Overlay asks the person once per task for the real pointer
    and keyboard, and remembers the app in `local-tools/computer-use.json`. The whole screen (`app: "screen"`) always
    needs it. When the person moves the mouse or types, the agent pauses and looks again.
  - **What the person sees.** A cursor with what the agent is doing, for the whole task; a pill with the app and mode and
    a Stop button; and a border in full control, where Esc stops too. Stop ends the private thread's run.
  - **Asking.** With permissions on Ask, the first call of a task that acts asks, and covers the task. `confirm: true`
    always asks. A control named like sending, buying or deleting is held until the agent confirms.
  - **Permissions.** macOS checks Overlay Desktop for Accessibility and Screen Recording, because the helper is its child.
  - **Where it is.** Overlay Desktop compiles the helper from the host's source and signs it with the app. The host from
    npm alone has none and doesn't advertise the feature. Older hosts get "update Overlay Desktop" before anything is sent.
  - **Chromium's dropdowns** stay open after a choice and ignore a request to close, so the helper sends Escape to them.
  Checked on a real Mac (2027-01-01) in a test app and a Chrome page: lists by name, dropdowns, menus, a second window,
  sheets, drawing on a canvas, and full control with Esc and pausing for the person. Games, iPhone Mirroring and Electron apps are unproven.
- **Fast relay.** Convex tells the waiting server at once when a call arrives or is answered
  (`local-call-signals.ts`), over one connection per server. Each wait also checks every second, or as often as before
  (150 and 250 ms) when that connection fails.
- **Folders.** The person who connected a Mac, or a workspace owner or admin,
  can change its approved folders (`PATCH roots`); the host applies the change
  when it next renews its credential, within 15 minutes. `POST mirror-to-files`
  mirrors one of them into Overlay Files for a synced thread.
- **Unavailable reasons.** When no usable Mac is found, `unavailableReason`
  reports whether the user's Mac is offline (with its last check-in),
  connected without local tools, or not set up, and the tool result tells the
  agent what the user should turn on (Settings → Desktop → This computer, the
  "Let agents run threads on this computer" switch, which also keeps it on after
  a restart or sign-out). With no target and no cloud Computer bound, the
  Mac's reason is returned rather than the cloud's.
- **Folders are a scope, not a sandbox.** Use a restricted account, container or
  VM when strict isolation is needed.

## One entry per computer

Each connection is a row, and one Mac can leave several: a reinstall, a test build with its own device key, another
workspace. People see one entry.

- **Grouping.** `groupComputers` joins a person's rows with the same name, system and work folder; the online one leads.
  Settings and the Runs on menu both use it, and the switch and remove act on every row in the group. Two Macs with the
  same name and the same user folder would show as one; naming them apart in System Settings fixes it.
- **The same app connecting again replaces its old row** (same device key, owner and workspace), keeping the off switch,
  automations and folders of every row it replaces, including one revoked moments before to make room at the computer limit. `replacedByEnvironmentId` leads threads that name the old row to the new one.
- **The connection follows the person.** The app holds one connection, to one workspace, so a computer looked offline in
  every other. `ThisComputerLink` moves it to the workspace on screen after five seconds there with the window focused, if this
  computer was connected there before, is on and wasn't removed, and `canMoveConnection` finds no work in progress. A
  workspace it was never connected to still needs Connect.
- **Removing** revokes every row and its credentials. Only the person connects it again.
- **Chrome is part of its computer.** Overlay in the side panel hashes the ids of the local threads it can see and the desktop
  app does the same; `matchBrowser` joins the two when they share one (or when both have none and only one of the
  person's computers is open). Turning the computer off turns its Chrome off too. Unmatched browsers keep their own entry.

## Browsers on the same channel

The Chrome extension connects over these routes as an environment of kind `browser` (`chrome-extension.md`):

- **Never mixed.** A browser advertises `browserTools` and takes only `browser` requests; a Mac takes everything
  else. Enrollment, capability updates and `enqueueByServer` all check this, and Mac lookups only consider `local`.
- **No folders.** Its grant is `{ mode: 'none' }`, which only a browser may have. The Agent Host's own schema refuses it.
- **Its owner approves it.** Approving makes someone the only user of an environment, and a browser holds its
  owner's sign-ins. So only the person who created the code can approve a browser, whatever their role.
- **Computer limit.** Browsers count toward it. At the limit, connecting replaces only the person's own offline
  environments of the same kind, so turning on a browser never removes a sleeping Mac. First it removes browsers
  nobody approved whose code has expired. Pending Macs are unchanged.
- **Who may start it.** A browser needs proof that the person sent the request themselves (`chrome-extension.md`).
  This Mac does not have that rule yet: an automation owned by an agent runs as an ordinary agent turn, so the
  "Automations never use a Mac" rule above covers only automations in personal chats and workspace automations.

## Permission

A person's computers are resources a thread asks for, listed in Settings → Computers with their online state.

- **Off.** The switch sets `agentEnvironments.pausedAt`: `findForUser` (computers and browsers) skips it, the agent
  is told it is off, and `localToolCalls:enqueueByServer` refuses calls to it (`LOCAL_TOOLS_PAUSED`); `claimByServer` hands out nothing
  while it is off, so a call queued just before expires. Threads running on the computer itself still run; the switch is about other places using it.
- **A cloud thread asks once.** In a person's own thread, a computer tool call that would reach their computer (target
  `local`, or no target when the agent has no cloud computer) needs approval through the usual Approve card. Once
  approved the thread records the computer (`conversations.allowedComputerId`) and stays in the cloud; later calls
  to that computer don't ask. A call that would reach a different computer asks again, and approving it records that
  one instead. This holds for a chat with Overlay itself too, where a call with no target runs on the cloud Computer
  when the person has one. There is no "allow once" yet. Rooms others can read never get the computer tools.
- **Automations can't ask.** In an automation, only agents listed in `automationAgentIds` may use the computer;
  others get a message telling the person where to allow them.

## Who sees which Computer

The same rule holds for every Computer row, in `ComputerService.canAccess` and the live `computers/browse:list`: a
person's own Computer is theirs only; a workspace-visible agent's is open to members; a personal chief's is its
person's only, never the workspace owner's; another creator-only agent's is its creator's and the workspace owner's;
a Computer whose agent is gone falls to the workspace owner so it can still be stopped.

## Host package

`overlay-agent-host connect <code> --server <origin> --local-tools --run`
enrolls and runs; `run --config`, `doctor --config` and `service
install|uninstall|status --config` (macOS launchd) restart and inspect it.
`config.json` must say `"localTools": true`; a configuration written for a
third-party agent is refused with a reconnect message. Host and protocol
versions are released together; the web enrollment command, desktop pin and host
CLI must name the same version (`bun run verify:agent-host-release`, and
`scripts/ci/desktop-web-shell-boundary.mjs` checks the desktop pin). Publish with
the `publish-agent-host` workflow after `bun run check:local-computer:release`.

The same package's `private` command, started by Overlay Desktop over IPC, runs
private threads and the person's local (stdio) MCP servers for them
(`private-threads.md`). Synced threads on This Mac don't get local MCP servers:
their agent loop runs in Overlay, and the local tool channel carries only the
computer tools. Overlay Desktop offers local servers only when its bundled host
names the `overlay-private-local-mcp-servers` feature, so a desktop pin bump to a
host release that has it is what turns them on.

## Removed third-party agent data

`convex/migrations/purgeConnectedAgents.ts` deletes everything the removed
connected-agent feature stored (bindings, remote sessions and runs, commands,
events, MCP calls, drive data, artifacts, agent accounts and imported configs).
After the deploy that removed the feature: run
`scripts/db/purge-connected-agent-credentials.ts` (vault secrets, then their
rows), `migrations/purgeConnectedAgents:purgeRemovedTables` and
`migrations/purgeConnectedAgents:purgeRemoteRuns` against each deployment. Once
production reports nothing left, delete that migration, the script,
`convex/lib/retiredConnectedAgentSchema.ts` and the remote-run fields on
`conversationAgentRuns` and `conversationMessages`.

## QA

`bun run check:local-computer` covers Convex, server, protocol and host. A
protected Preview needs `--hosting-auth-file` (a private, one-shot file holding
the exact Preview origin and the project bypass secret; see
`browser-testing-with-agent-browser.md`). Real screen and input control needs a
Mac that has granted the permissions above.
