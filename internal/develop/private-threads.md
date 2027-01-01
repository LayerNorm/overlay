# Threads on this computer

The [CLI](../../apps/cli/README.md) shares the Desktop thread service, SQLite schema and per-turn access renewal. CLI history is separate and scoped to the server origin, account, workspace, agent, real working directory and explicitly selected local MCP programs. The saved agent must allow the local computer. Starting a stdio server also requires the MCP grant. A pending decision can be resumed by thread ID without resending the message.

Archiving a local thread hides its ID on this device for the current user and workspace, including any matching synced copy. Undo and Settings → Archived restore it. No messages or titles go into the archive preference. Other devices and running turns are unaffected.

An agent thread runs in one of two places, chosen in the composer's **Runs on** menu (and changeable later, see
**Moving a thread**): the
**cloud** (a Convex conversation, readable on any device; with a Workspace agent, readable by the whole workspace, see `agent-thread-ui.md`) or **this computer** (the desktop app's own agent loop,
described here). A thread on this computer has most of a cloud thread's tools, memory, attachments, @mentions and + menu
(the gaps are listed under **Not yet like a cloud thread**), and its transcript is stored only on the computer until the person turns **Sync** on. It calls the agent's own model from
a key saved on the computer or through Overlay's servers: the agent's provider connection (a subscription or API key
from Settings → Providers), in a paid workspace or on Free with only this person, or Overlay's metered models, in a
paid workspace only. Folders and computers as resources:
`thread-folders.md` and `local-computer.md`.

Desktop New thread (sidebar or shortcut) creates directly in the last viewed location for this user and workspace.
`useNewAgentThread` remembers only a boolean, in memory when storage is blocked. No history favors this computer
if the bridge and agent allow it. A failed local create does not silently retry in the cloud. Only an explicit
switch to this computer replaces an empty cloud thread through
`agents/threads:discardEmpty`, which refuses a thread with any message or a bound automation. A refusal leaves the
thread where it is.

## Starting and resuming in Chrome

On a connected Mac, Chrome uses the same Desktop service, local storage, events and approvals as
the desktop window. The panel can select this computer before sending, and list and resume existing
threads in the same account and workspace. It does not enable Sync. Keep the web app's thread bridge
separate from its general Desktop context. See `chrome-extension.md` for connection and QA details.

## Harness parity

Private transcript rows use the shared link chooser and keep the file ID on document chips. Copy includes visible message text and excludes tool arguments and attachment metadata.

Agents get the same instructions everywhere. `agent-instructions.ts` in the bridge package builds them for cloud threads,
personal chat, automations, threads on this computer and the CLI. It lives there because the Agent Host runs without the web
server. Never write a second version of a rule for one surface. Each surface only adds what it alone knows:

| Surface | Add-on |
| --- | --- |
| Cloud threads | Turn context, and the runner's saved state, artifacts and children (`src/server/harness/context.ts`) |
| Personal chat and automations | Notebook, attachments, requested tools and automation mode (`conversations/act/instructions.ts`) |
| This computer and the CLI | Folders, home, date and thread recall (`private-threads-instructions.ts`). The server sends the agent's role, skills and memory with its tools (`private-thread-tools.ts`), since the host doesn't know them |

The few sentences that differ because of where a thread runs use `surface: 'computer'`: other agents, follow-up tasks and
automations run in the cloud and can't reach this computer. `agent-instructions-parity.test.ts` fails when a cloud agent gets a
sentence this computer doesn't, unless it is listed there with a reason. Changes reach computers with the next Agent Host and
Desktop release.

Apply harness improvements to both the cloud runner and the private Agent Host. Keep shared
plan inputs, prompt caching and verification guidance in the bridge package, and verify both
execution paths before rollout. Roll out the Agent Host and the desktop bundle for local changes.

Private threads batch ready plan changes in order and save the successful prefix in one write.
After substantial tool work, the next model call reviews the requested entry points and independent
failure cases before answering. The current plan and completion prompt are model-only state.
Shell output defaults to 8,000 characters and longer output remains accessible through its saved log.
Direct Sol Responses uses explicit cache boundaries. The hosted relay continues to control provider
settings on the server.

## What runs where

| Piece | Where | Code |
| --- | --- | --- |
| Agent loop | `overlay-agent-host private --state-dir <userData>/private-threads`, started by Overlay Desktop with a Node.js IPC channel (no port) | `packages/overlay-agent-host/src/private-threads*.ts` |
| Transcript | `private-threads.sqlite` in that folder (`node:sqlite`, Node 24), AI SDK UI messages saved after every step. `PRAGMA user_version` 2 since Agent Host 0.10.0 | `private-threads-store.ts`, `private-threads-schema.ts`, limits in `private-threads-limits.ts` |
| Recall | `search_this_thread` and `read_this_thread` let the agent find and read its own thread's original messages | `private-threads-recall.ts` |
| Activity | Tool calls, edited files and totals for the whole thread, for Progress and Changes | host `private-threads-store.ts`; web `usePrivateThreadActivity.ts` |
| Computer tools | In the host process, through the same `LocalToolExecutor` that serves synced threads; the run may use only the thread's folder, or `~/Overlay Files`. Exec, files and terminal everywhere; browser and open URL too; screenshots and input on macOS. Inputs, approval rules and browser result text come from the bridge protocol's `computer-tools.ts`, shared with the cloud tools | `private-threads-tools.ts` |
| Waiting | `harness_wait`, a timer in the host that Stop ends at once (`tool-catalog.md`) | `private-threads-tools.ts` |
| Coding tools | `computer_search` (read-only ripgrep, no approval), `computer_check` (the project's own tsc and ESLint, approved like a command) and `explore` (a short-lived read-only helper on the thread's model). See **Coding tools** below | `local-tools-search.ts`, `local-tools-diagnostics.ts`, `private-threads-explore.ts` |
| Undo | A copy of each file a turn writes or edits, so the person can undo the thread's latest turn that changed files | `private-threads-checkpoints.ts` |
| Project instructions | `AGENTS.md` from the thread's folders, read again each turn (`thread-folders.md`) | `local-project-instructions.ts` |
| Questions and plans | `harness_report_blocker`, `harness_set_plan` and `harness_update_step`: the cloud's names, question rules and card | `private-threads-control.ts`; bridge protocol `run-question-tool.ts`, `run-plan.ts` |
| Titles | One call to the thread's own model after its first message | `private-threads-title.ts` |
| Context | Before each step, `compactHarnessPrompt` (bridge protocol `agent-context.ts`, shared with the cloud harness) folds older history into a summary written by the thread's model once the prompt passes 80% of the model's context window; the summary and the last message it covers are saved on the thread, so later turns read and send only what follows it | `private-threads-context.ts` |
| Overlay tools | Overlay's MCP server `/api/mcp`, called from the host with `@ai-sdk/mcp` for the length of one turn | host `private-threads-overlay-tools.ts`; server `src/server/mcp/private-thread-tools.ts` |
| Local MCP servers | stdio servers the person runs on this computer: the list in `private-threads/local-mcp-servers.json` (name, command, arguments, folder, names of environment values), the values in one keychain entry per server (`local-mcp-env-<id>.enc`). The host starts them with the official MCP SDK's `StdioClientTransport` and `@ai-sdk/mcp`, shares a running server between turns, stops it after 10 idle minutes, when it is removed or changed, and on quit | desktop `local-mcp-servers.ts`, `private-threads-service.ts`; host `private-threads-local-mcp.ts` |
| Overlay tools token | `POST /api/v1/mcp/private-thread` `{workspaceId, agentId, renewal?}`, asked for by the desktop main process with its own signed-in session before each turn and to renew it during one; sealed `ovmcu_t_` value naming person, workspace and agent, valid one hour, no grant row | desktop `private-threads-access.ts`; `McpAccessService.issuePrivateThreadToken` |
| Model keys | System keychain through Electron `safeStorage` (`secure-storage/private-model-key-<provider>.enc`); passed to the host per run, in memory | desktop `src/main/services/private-threads-service.ts` |
| Through Overlay's servers | `POST /api/v1/private-threads/model-access` gives the desktop a one-hour `ovmcu_m_` token (paid workspaces, or Free with only this person for the agent's provider connection); the host sends each model call to `POST /api/private-threads/model`, which runs it on Overlay's model gateway or on the agent's provider connection, like a cloud agent call, and streams the parts back. Overlay Desktop says it can do this with the bridge capability `modelRelay` (0.7.1) | host `private-threads-overlay-model.ts`; bridge protocol `private-model-relay.ts`; server `src/server/private-threads/model-relay*.ts` |
| Bridge | Capability `localThreads`: `list`, `get`, `create`, `send`, `stop`, `update`, `delete`, `keys`, `setKey`, `models`; with `localThreadPages`, pages for `list` and `get`, `send` with only what is new, `activity`, `edits` and `search`; events `localThreads.chunk`, `localThreads.turn`, `localThreads.threads` | `packages/overlay-desktop-bridge/src/index.ts` |
| UI | The agent page renders `private_…` ids with `PrivateThreadExperience` (AI SDK `useChat` over `DesktopChatTransport`), never querying Convex with them | `src/features/chat/components/private-threads/` |

The desktop app bans AI SDKs in its own source (`check:no-provider-sdks`), so every model and provider call lives in
the Agent Host package. Overlay Desktop ships the host from npm (`agent-host-bundle/package.json` pins
`@layernorm/overlay-agent-host`), so a host change reaches the app only after the package is published and the pin is
bumped.

## Free, chats and automations

Free works on the person's own computer with their own AI, and never in the cloud. In the desktop app, agents, chats and
automations in a Free workspace open and start here. A thread's id says what it is: `private_chat…` is a chat with
Overlay, `private_auto<automation id>` is an automation's thread, and anything else belongs to an agent
(`src/shared/agents/private-threads.ts`).

- **One prompt.** `useBillingBlock` is the only notice for a plan or balance that can't run the work, and
  `localModelNotice` the only one for a missing AI on this computer. Both draw `ComposerNotice`. `openConnectAi` opens
  the one dialog for connecting an AI, which also moves the agent, chat or automation that asked onto one of its models.
- **Their own AI stands in.** On Free, work set to a model Free can't run uses the model the person chose for this
  computer (`useLocalChatModel`), or the best of their connected ones (`ownModelInstead`). Nothing is saved on the agent,
  because a workspace agent can't be saved on one person's AI. Menus show the model that really runs.
- **Chats** use the model in `useLocalChatModel`, kept per workspace on this computer. Paid workspaces choose This
  computer or Cloud under the message box (`NewWorkPlaceMenu`).

### Automations on a computer

An automation with `localEnvironmentId` runs on that computer. Only its owner's own connected computer is accepted, and
never for a workspace automation. Event-triggered automations stay in the cloud.

- Its next run is `localNextRunAt`. The cloud scheduler reads only `nextRunAt`, so it can never start one. Readers get a
  single `nextRunAt` from `withNextRun`.
- `LocalAutomationRunner` (in the desktop app's window, for the open workspace) reads `automations/local.waiting`, takes a run with `claim`, sends the
  instructions to the automation's thread and reports with `finish`. What it said never leaves the computer.
- `claim` is atomic, so two windows can't run the same one. The next run is counted from now, so several missed runs
  happen once. Run now from another device waits for the computer, and fails after a day.
- Its page and its run may both start its thread, and the desktop app refuses calls while eight are under way, so
  `ensureAutomationThread` tries again before it gives up. The page reads the message from disk when the run starts.
- A run left open by a reload or a quit is settled from its thread (`settleLocalAutomation`). A run that stopped to ask
  something completes with `stage: 'asked_owner'`.
- A computer can't wake itself: the Mac has to be awake, with Overlay open on that workspace.

## Moving a thread

In the desktop agent view, changing **Runs on** replaces only the thread ID in browser history.
`ThreadSwitchBoundary` keeps the current view visible and inert until the destination passes the normal
scope checks and loads. It hands unsent text to the new composer in memory. Navigating elsewhere
cancels the visual handoff. The fallback after five seconds lets genuine access or loading failures surface.

Where a thread runs can change at any point. To the person it stays one thread: the earlier part is shown read-only
above the new part, and a centred status line with no rules marks the move (`MovedThreadParts.tsx`). Under the hood
each move makes a new place for the thread and links the two.

- **Cloud → this computer** (desktop app, `usePrivateThreadSwitch().moveStartedToComputer`, needs the bridge capability
  `threadMoves` and Agent Host `overlay-private-thread-moves`):
  1. A Files folder is copied into `~/Overlay Files/<name>` on the computer, beside anything there
     (`POST /api/v1/agent-environments/{id}/copy-from-files`, `copyFilesFolderToMac`). It returns a mirror manifest.
  2. `localThreads.create` with `continues: <conversationId>`. The desktop main process, not the page, reads what was
     said from `POST /api/v1/private-threads/earlier` (`threadMoves.earlierTextByServer`, owner only) with its own
     session, and the host saves it as the thread's opening summary and its `continues` column.
  3. `threadMoves.moveToComputer` marks the conversation `movedToComputer`. From then on
     `startAgentTurn` refuses it (`THREAD_MOVED_TO_COMPUTER`), the thread list hides it, and opening it goes to the
     synced copy or says where it went. Because it is no longer listed, the agent page's thread check
     (`useAgentThreadScope`) asks `threadMoves.forConversation` before refusing an old link.
  4. Sync turns on (thread and folder when a folder came down, with the manifest so mirroring updates the same files).
     The person can turn it off; the earlier cloud messages still show on the computer.
- **This computer → cloud** (`useLocalThreadSync().moveToCloud`): a thread with a folder on the computer asks first,
  then syncs everything, including the folder to Files. `localThreadCopies.moveToCloud` makes the cloud thread with that
  Files folder and `continuedFrom` the copy, and marks the copy `movedTo`. The thread on the computer is deleted, the
  copy is no longer listed, and its link opens the cloud thread. Deleting the cloud thread deletes the copy.
- **Free has no cloud threads.** `startAgentTurn` refuses cloud agent turns on Free (`workspace_execution_required`,
  shown as **Choose a plan**), `moveToCloud` refuses with `CLOUD_THREADS_NEED_PLAN`, and choosing Cloud anywhere opens
  the plans (`threadMoves.cloudAllowed`).
- **Moving more than once** (`convex/agents/threadChain.ts`): each move still starts a new place, linked to the last
  (a cloud thread's `continuedFrom`, a copy's `continuesConversationId`). Walking those links gives the whole thread:
  every place shows all earlier parts in order with a status line at each move (`threadMoves.history`,
  `EarlierParts`), each agent is given all of it (`earlierTextByServer`, `transcriptByServer`), an old link opens the
  newest place (`forConversation`), and deleting the thread deletes every place. We chose links over splicing the
  computer's messages back into the first cloud thread: each place keeps one transcript store, and the person sees one
  thread either way.
- **Not yet:** folder version history isn't kept when a mirror replaces a changed file. Deleting a synced thread on
  the computer leaves its earlier cloud part hidden in Convex.

## Sync

The **Sync** switch, last on the row under the message box, copies the thread to the person's workspace after each
turn so they can read it on any device. Off, nothing of it is stored by Overlay.

- **What is copied.** `useLocalThreadSync` reads the thread through the bridge from the last copied message and sends
  new or changed messages to `agents/localThreadCopies:append` (50 a call, by position). Each message is the AI SDK UI
  message without images and with tool input and output cut to 4,000 characters (`src/shared/agents/local-thread-copy.ts`).
  Rows: `localThreadCopies` and `localThreadCopyMessages`; only the person who synced it can read or change them.
- **Thread and folder, or thread only.** Turning Sync on in a thread with a folder asks which. With the folder, after
  each turn `POST /api/v1/agent-environments/{id}/mirror-to-files` uploads changed files into one Overlay Files folder and
  removes files deleted on the computer, from a manifest of hashes saved on the copy (`mirrorMacFolderToFiles`).
  Copy to Overlay Files is gone. The upload reads the folder through this computer's connection to the workspace, which
  reads only approved folders: until it is connected (Settings → Desktop → This computer) the dialog offers thread only
  and says how to connect it, and choosing Thread and folder approves the folder there (the option says cloud agents can
  then use it, asking first).
- **Free syncs up to 100 threads** per person in the workspace (`FREE_PLAN_SYNCED_THREAD_LIMIT`). `start` counts the
  person's copies there (at most 100 rows; copies are deleted when Sync is turned off, so every row counts) and refuses
  a new one with `FREE_SYNC_LIMIT`. The switch stays off and says "Free syncs up to 100 threads. Turn Sync off on
  another thread, or move to Personal." (`src/shared/billing/free-plan-limit-errors.ts`). A thread already synced
  keeps syncing.
- **Turning it off deletes the copy** (`stop`, in batches of 200). Deleting the thread does too. Files already
  mirrored stay in Overlay Files like any other file.
- **Elsewhere.** The sidebar lists synced threads not on this computer (`localThreadCopies.list`). Opening one shows
  the copy (`SyncedThreadCopy`) with **Continue on your computer** while Overlay is open there (next section), and
  **Continue in the cloud**, which starts a cloud thread with the same agent (`continueInCloud`,
  `conversations.continuedFrom`); that agent reads the copy's text first (`continuedThreadInstructions`, at most
  60,000 characters).
- **Attachments.** Images go to the model as files; documents are read in the page and sent as text in an
  `<overlay-files>` block (`private-message-files.ts`). Needs the bridge capability `threadComposer` and Agent Host
  `overlay-private-thread-files`; older apps keep the text-only composer.

- **Mentions.** The @ picker is the cloud's (people, agents, files, skills, apps, MCP servers, chats). The text keeps
  `@Name`, and an `<overlay-mentions>` block at the end of the message, hidden in the transcript, tells the agent what
  each name is, its id and which Overlay tool opens it (`mentionsNote`).
- **The + menu** has attach, mention and Memory, and files can be dropped on the thread. It shows no tool requests (Web
  search, Browser), because `localThreads.send` has no field for them.

## From a browser

A synced thread can be continued in any browser while it keeps running on its computer.

- **The desktop app runs it.** The browser saves a command (`agents/remoteThreads:send`, table `localThreadCommands`:
  a message, answers to approvals and questions, or stop). The app's main window there subscribes to its own commands,
  claims each once and sends it through the bridge like a message typed there (`RemoteThreadRunner`, `remote-turn.ts`),
  so files, keys, approval mode and tools are the same. This is web and Convex only: it needs no host or desktop release.
- **The reply.** While it runs, the reply goes to `localThreadReplies` about once a second (less often when long, at most
  600 KB), then the usual Sync upload saves it and the command ends. `local-thread-upload.ts` does one upload per thread at a time.
- **Who may.** Only the person who synced the thread, and only on their own computer, checked on send, claim and progress.
  A computer that is off or removed runs nothing, even a message sent just before.
- **Online here means the app is open**, not that the Agent Host answers: the window reports every 30 seconds
  (`agents/computers:reportOpen`) and counts for 150. A message nobody claims in 30 seconds goes back in the box.
- **One turn at a time** per thread. A claimed turn whose computer stops reporting for 150 seconds no longer holds the thread. If
  the page there reloads, the turn goes on and the new page reports how it ended.
- **Text only.** Files, changing the folder, retry, delete and branch still need the computer itself.
- Commands and replies are deleted hourly once old, and with the copy.

## Activity and follow-ups

Synced-copy subscriptions wait for authenticated access. A sidebar lookup failure leaves local and cloud rows available with a short notice until the subscription recovers. Show “Not synced” only after the list confirms it.

The sidebar joins the desktop list's running IDs to this person's threads in the workspace. A running thread counts
as working for its agent and appears in Activity, whether or not Sync is on. Synced copies alone provide no live status.

Enter steers and Cmd/Ctrl+Enter queues text and mentions. A steered draft stops the local turn and is held out of the
queue, then sends ahead of other messages as soon as the host has stopped (the host refuses a second turn while one
runs). Dispatch waits for the host and the page to finish, including any transcript refresh after stopping. Pending questions
and approvals hold the queue. Manual Stop pauses it. The queue stays in browser storage scoped to the workspace,
person and thread, and drains when the thread is open.

## Links to files on this computer

A reply links to files the agent made with `file:///Users/...`. The sanitizer drops `file:` hrefs and the desktop
window opens only web links, so the markdown rewrites them to `#overlay-local-file-<path>` (`remarkLocalFileLinks`) and
the thread page sends clicks to `localFiles.open`. The desktop app resolves symlinks, opens plain folders and media or
document files (video, audio, images, PDF, text) in their app, and only shows anything else in its folder: programs,
scripts, installers, app bundles, web pages and Office files. A link the agent wrote, even one a page it read asked
for, can then never run a program. Older desktop apps without the `localFiles` capability get a toast asking to update.

## Replies and folders work as in a cloud thread

Where a thread runs, and its folder, are updates to the thread. They never change what a person can do in it or how what
was already said looks.

- **One action row.** `AgentReplyActions` draws Copy, Retry, Delete, Reply and Branch for both kinds of thread, and
  `RoomChatActions` is what each must fill in: `useAgentThreadTurnActions` in the cloud, `usePrivateTurnActions` here
  (`localThreads.deleteTurn` and `branch`, host capability `threadTurnActions`). `thread-actions-parity.test.tsx` fails
  when only one of them offers an action. Add new reply actions there, never to one screen.
- **Retry** deletes the reply, keeps its request and sends that again. A message that got no reply has **Try again**.
- **Reply** quotes the message in a hidden `<overlay-reply>` block after the person's words.
- **The part said elsewhere looks as it did.** The cloud part of a moved thread is drawn by the cloud thread's own row
  (`EarlierCloudMessage`). `ThreadPartActions` lets it, and a synced part in a cloud thread, quote into the open message box.
- **Sync follows deletes and folder changes.** Deleted messages leave the copy (`localThreadCopies:removeMessages`). A new
  folder gets its own Files folder, because the mirror deletes what is no longer there and would empty the last one's.
- **The relay never sends what it would refuse.** A computer saves each reply and sends it back with the next call. So
  `relayedPart` holds back parts that `relay-call-options.ts` doesn't accept from history. Claude's `anthropic.message_start`,
  saved before that rule, is dropped. When a provider SDK adds a part type, decide both directions together.

## Not yet like a cloud thread

These are parity gaps, not requirements of local storage. The full composer uses the same attachment viewer as cloud;
older hosts without both `localThreadPages` and `threadComposer` retain text-only input. A document picked for
Overlay Files still uploads there; opening its preview does not turn on transcript Sync.

- The sidebar doesn't show a thread waiting for an answer or send notifications.
- Opening drafts and creating automation drafts from reply blocks are not wired up.
- Replies don't say how long they worked, because the Agent Host saves no times with messages. That needs a host release.
- The cloud part of a moved thread can be copied, quoted and branched from, but not retried or deleted: the agent here was given those words when the thread moved.
- A thread here can use a folder on this computer or one from Overlay Files, copied here first. GitHub repositories are cloud only.
- Connector and remote MCP calls that their server policy says need approval are refused instead of asking.
- No pull requests in Changes or on the sidebar row, no Files or Assignments page, and Progress shows only the newest plan.
- No sub-agents beyond `explore`, no assignments, and no automations bound to the thread.
- No share, mute or rename in the thread menu. Archive, there and in the sidebar, is per device.
- Local threads lack per-prompt tool requests. Both the cloud agent DM and local composer hide generation modes. Questions, undo, Chrome and local MCP depend on host capabilities.

## Any length

A thread has no maximum. Every limit is on one operation, is listed with its reason in `private-threads-limits.ts` (host)
or `private-thread-limits.ts` (web), and has a next page, part or batch.

- **Pages.** `get` returns the latest 30 messages, or those before, after or around a message id. A page also stops at
  1 MB, but always has at least one message. A message larger than that comes alone, as its first pieces (next rule). `older` and `newer` are the ids to continue from. The thread list pages
  by time, then id; the sidebar loads every page, then reads only the first one after a change.
- **Very large messages load in pieces, only for showing.** A reply opens at its end, with the answer, and what the
  person wrote opens at its start. `private-threads-pieces.ts` splits a message the same way every time. Parts up to
  128 KB are whole, longer text is cut into slices, and any other large part, such as a tool result, is a placeholder
  with its call and, if small, its input. A page lists such messages in `shortened`. **Show more** loads the next run of
  pieces (`localThreads.pieces`, 1 MB). Once they're all loaded, each click loads one placeholder's JSON
  (`localThreads.part`, slices of 262,144 characters). Nothing is left out except model data kept beside long text,
  which isn't shown. Each message has a `revision` that changes whenever it does. A request with an old one returns
  null, and the page reads the message again, so two versions never mix.
  - *The full message is always used for everything else.* Saving, approvals, summaries, search and the model all read the
    database. The host never shortens the latest reply while it runs or waits for approval. The page keeps pieces
    outside `useChat` (`useShortenedMessages`) and can't send a message back, so a partial copy is never saved. Older
    pages, which can't load pieces, still get whole messages.
  - The host reads and parses the whole message for each request, so its cost grows with that one message's size.
- **Only new content is sent and saved.** `send` takes `input`: `{message: {id, text}}`, or `{approvals}`. The host reads
  the rest from SQLite and never takes history, roles or tool inputs from the page. Answers must match, exactly and
  once each, the actions the latest saved reply is waiting for. Forged, stale, partial and repeated answers change
  nothing. Sending the same unanswered last message again tries it again; any other used id is refused. A message
  that isn't sent goes back in the message box. One message can have 4 million characters (about a million tokens); longer
  text can go in a file.
- **Places never change.** A message keeps its `position`, and each save writes one message, or nothing if it hasn't
  changed. The `id` column is the message's id, because older hosts saved new replies without one.
- **Calls that can't finish are closed.** When a turn ends, or a new message passes by a waiting request, open calls
  become errors or denials. Otherwise a model refuses the thread, because a call has no result.
- **Long replies are saved in parts.** A reply closes at the first step past 256 KB (or 4 MB of screenshots) and goes on
  in a new message, with its own `start` chunk and a fresh agent loop that continues from the same model messages. The page
  joins the parts into one row and one message (`privateThreadWindowRows`, `replyGroups`, `joinedReply`), so the reply has
  one "Worked for", one Copy and keeps working until the last part ends. Rendering each part on its own settled every
  earlier part mid-reply. The row keeps an anchor for each part's id, so search can still jump to it. This bounds what each step saves, what the page copies and what the loop keeps in
  memory. `useChat` reads one message from one stream, so `PrivateTurnStream` gives each part its own, and
  `continueReply` starts the next only once the last request is cleared. Starting sooner makes `useChat` abort that
  request, which would stop the turn.
- **Turns read only what they send.** That is the summary and the messages after its boundary. If they don't fit (an
  old thread without a summary, or a smaller model), the newest are kept, filling about 40% of the usable window. The
  rest are folded into the summary in batches of about half of it. Each batch is saved, so a stopped turn doesn't start over. If
  the model can't write a summary, the turn still runs on the newest messages. A boundary never covers a message kept
  word for word.
- **Context windows come from a catalog, not the model's name.** Overlay's models use the server's catalog (`model` in
  the model-access response). Anthropic, Google and OpenRouter keys use the provider's model list, read once while the
  host runs. OpenAI's API and provider connections don't report one, so those models, and any that can't be read in 5
  seconds, use the cloud's safe default of 128,000.
- **The originals stay readable.** The recall tools' thread is set by the host after the owner check, so the model
  can't name another. Results are pages of at most 10 matches, or about 12,000 characters when reading, and long
  messages come in 4,000-character pieces. Each thread has its own search table, made when its first summary is written
  or it is first searched. Search matches whole words, so it can miss text in languages written without spaces; reading always works. Images
  and the recall tools' own results aren't indexed.
- **People can search a thread.** `localThreads.search` finds what the person or agent said, not tool calls. Every
  whole word must match, in any order and case. Synced thread search puts the best match first. This puts the newest
  first, with one result for each message, because that stays fast and its pages can't change while a reply is
  saved. The store indexes newest first, in batches of at most 100 messages or 1 MB, with other threads running in
  between. A search waits up to 400 ms, then answers with `complete: false`, and indexing goes on. It only looks at
  messages newer than the first one not indexed yet, so `next` continues without skipping any. `privateThreadSearch` connects
  it to the find bar that other threads use (⌘F or Ctrl+F, or the thread menu), and `openMessage` in `usePrivateThreadWindow` opens a result.
- **Opening a message works as in rooms.** `openMessage` loads the page `around` it if needed, centres it and
  highlights it for 2 seconds. It returns false if the message isn't in the thread, and throws if the page can't
  load. Until the jump ends, pages don't load or unload and nothing else moves the reader. The newest messages stay, with the live
  reply or a waiting request. After a jump, the list follows the end again only once the reader scrolls there.
- **Pinned, unread and archived are kept on this computer** (`useLocalThreadMarks`), as ids and times only. The sidebar's
  menu can rename, move to the cloud and delete a thread only on the computer that has it.
- **Deleting is complete.** The thread, its title and its summary leave their owner at once, and its search table is
  dropped. Its messages and activity then go in batches of 500, so other threads keep running, before `delete` returns. The
  host finishes a deletion cut off by quitting when it next starts.
- **The page keeps a window.** `useChat` holds the newest 30 to 60 messages, so the live reply, or one waiting for
  approval, is never unloaded. Other pages load within 1.5 screens of the reader and unload once they are more than 5
  screens away, so short pages can't keep loading and unloading. The first visible message stays in place. After
  scrolling far up, the messages between the pages and the newest ones are unloaded. Scrolling down loads them, and
  Jump to latest goes straight back. Rows are one flat list (`privateThreadWindowRows`), ready for a virtual list.
- **Activity is separate from the window.** The host counts calls and edited lines as it saves (database triggers keep the totals).
  `usePrivateThreadActivity` returns the totals and the pages, refreshes after each saved step and adds the running
  step's calls from the reply on screen. `host-activity.test.ts` checks that lines are counted as tool rows count them. Progress
  shows the saved plan. Calls that make plans or ask questions aren't counted or listed as work, as in other threads.

### Versions

- **Database.** An older file is updated in one transaction when the host opens it. Nothing saved is rewritten;
  messages that share an id, or have none, only get a new `id` column value. Activity is indexed when first read and text when first
  searched (at most 2,000 older messages a thread). Going back to an older host still works: its changes are marked and
  indexed again later. But a host from before `computer_terminal` `status` and the browser debugging actions refuses a
  thread while messages with those calls are in its context. A file from a newer version is left alone, and every request says to update Overlay.
- **Host and desktop.** Protocol version 2 adds the feature `overlay-private-thread-pages`. The desktop app looks for
  it in the bundled host before offering `localThreadPages`, and refuses a host whose `ready` message disagrees, or
  whose protocol is newer, before anything is read. The host refuses requests from an app that doesn't match.
- **Web on an older desktop** (0.8.0 and earlier): without `localThreadPages`, the page still loads and sends the whole
  transcript, up to 2,000 messages. Delete `legacy-desktop.ts`, the `paged` checks and the `messages` form of
  `localThreads.send` once the minimum supported desktop app has `localThreadPages`.
- **An older page on a newer desktop** (a self-hosted server, or a page opened before an update): the desktop app still
  answers calls without `page` in full, and takes only the last message or answers from a transcript. Delete
  `private-threads-legacy.ts` once every supported server's page uses `localThreadPages`. The branches for an older
  host can go as soon as the bundled host is 0.10.0.

## Rules

- **Changing location before the first message.** Choosing Cloud in Runs on creates an empty cloud
  thread with the same agent and deletes the empty local one (`usePrivateThreadSwitch.moveToCloud`), and This computer
  does the reverse. Convex refuses to delete an agent's last thread, which then simply stays. Threads that were
  "synced threads on this computer" before 2026-12 are cloud threads that use the computer: they show **Cloud · Uses
  <computer>** and can be continued anywhere.
- **Owned by one person in one workspace.** Every bridge call names `{userId, workspaceId}`; the host lists and opens
  only that owner's threads. Another account on the same computer sees none of them.
- **Folders the page cannot invent.** `create` and `update` accept only `~/Overlay Files`, folders chosen in the system
  folder dialog (`localComputer.chooseFolder`, remembered in `private-threads/folders.json`) and folders already
  approved for this computer's host connection.
- **Approvals as in cloud threads.** The agent's saved Permissions apply (`privateApprovalMode`): Auto runs everything
  without asking, anything else asks. Auto applies from the next turn once saved; Ask applies from
  the next turn as soon as it is chosen, even if it can't be saved (`withUnsavedAsk`), and closing the panel saves at
  once. An action denied before or after it never
  runs. Anyone who can edit a shared agent can set it to Auto, as for synced threads on this computer. In Ask,
  `computer_exec`, starting a `computer_terminal` session or typing into one, typing and keys, and clicks
  marked `confirm` ask first (`computerToolRequiresApproval`, AI SDK tool approval); the page answers with `addToolApprovalResponse` and the turn continues once every action has an answer. Only the latest reply can be answered.
  Use the AI SDK’s `isToolUIPart` and `getToolName` for approvals. Both named parts (`tool-*`) and
  `dynamic-tool` parts such as `create_agent` can pause a turn, including after reopening the thread.
  Tool names and inputs match the
  cloud computer tools so tool rows look the same.
- **The same panel as synced threads, without its cloud conversation.** `AgentRightSidebar` gets a null
  `conversationId`, so it shows Settings, Cloud computer, Progress and Changes, and leaves out Assignments and Files,
  which are stored with a cloud conversation. Progress and Changes read the messages loaded in the page
  (`privateTranscript`) until the panel uses `usePrivateThreadActivity`. A private thread id must never reach a Convex query. Settings saves the agent itself. Its
  model, instructions and Permissions apply to the next turn and its tools decide which Overlay tools and local MCP
  servers join. Turning off Local computer does not remove this computer's tools, and the reasoning level is not sent,
  because the desktop app's `localThreads.send` has no field for either.
- **The agent shows at once.** `privateThreadRows` adds the reply's row when a message is sent, before the desktop app
  has connected tools or called the model, and the real reply takes over the same row. Scrolling follows synced threads
  (`usePrivateThreadScroll`): a sent message moves to the top and a streaming reply never moves the reader. The desktop
  app asks for model and tool access at the same time.
- **Streamed text renders at a steady pace.** `useChat` uses `STREAM_RENDER_THROTTLE_MS`, like chats, and
  `UserMessageBubble` measures a message only when its size changes. Without these, chunks that arrive together can
  pass React's limit on updates in a row (error 185), which stops the reply from showing.
- **The thread's own model writes its title.** On the first message the host saves the start of it as the title, then
  makes one extra call to the same model, through the same route, beside the reply (`private-threads-title.ts`). The
  message never goes to Overlay's title API. It is one small extra call, paid for like the thread's other calls. A failed, late (20 seconds) or unusable answer keeps
  the first title, and a name the person chose is never replaced. Deleting the thread or quitting stops the call.
- **Keys are checked, never read back.** `setKey` lists the provider's models with the key before storing it; the page
  only learns which providers have a key. Keys are per computer, not per Overlay account.
- **Which source runs the model.** The agent's own model (`src/shared/agents/private-model.ts`). An agent on a provider
  connection (`byok/<connection>/<model>`) uses that connection in a paid workspace, and on Free when the workspace has
  only this person. If the connection fails, the turn
  fails: it never moves to a key on the computer or to Overlay's models. Where connections can't be used at all (a
  Free workspace with other people, or an older app), a key on the computer that has the same model runs it. A paid workspace
  that is low on budget or has a billing problem is not "without a plan": its call goes to the relay, which refuses it
  and says why. Any other model runs from
  the provider's key, an OpenRouter key, then Overlay's models when the workspace pays and the model is in Overlay's
  catalog (never on Free). If a key that might have the model can't be reached, the thread says so instead of using Overlay's models. A key its
  provider rejects doesn't block them.
  Nothing is chosen until billing has loaded. The thread stores `source/model`
  (`anthropic/claude-sonnet-4-6`, `overlay/anthropic/claude-sonnet-4.6`, `overlay/byok/<connection>/<model>`).
- **Connections are the cloud's connections.** There is no second sign-in on the computer (owner decision, 2026-11-29,
  replacing the bundled CLIProxyAPI, which never reached customers). Credentials stay in Overlay Vault. Each call checks
  plan access first, then that the agent may use the model (`agentConnectionScope`) and the person can still see the agent, then the
  same connection rules as cloud turns: a workspace agent may use only the workspace's connections, except in a workspace with one person (every Free or Personal workspace), where nobody else can read and it may use that person's own. The provider bills
  the call, so the workspace is never charged. A paid workspace still needs at least 2% of its budget left, like cloud
  turns.
- **Free uses the person's own models through the relay** (owner decision, 2026-12-04: Free is "your own ChatGPT,
  Claude or API key"). A workspace without a plan (`subscription_required`) with exactly one human member, the same
  condition as Free's Overlay tools, may run the agent's provider connection through the relay: no charge (connections
  never are) and no 2% check, since there is no Overlay cost. Overlay's hosted models are refused on Free (`402
  paid_plan_required`, "Overlay’s models need a paid plan. On Free, use your own ChatGPT, Claude or API key."), and a
  Free workspace with other people gets no relay at all. A paid workspace with a billing problem keeps its own refusal;
  it is never treated as Free. The decision is `privateModelAccessDecision` (`model-relay.ts`); the runtime check is
  `privateModelAccess` (`model-relay-runtime.ts`), used by `model-access`, renewal and every call.
- **Every relay call passes the cloud's checks** (Overlay's models and connections): the `models.use` permission and
  model grants, the "only zero data retention models" setting (which refuses connections, as in the cloud), a paid
  workspace with at least 2% left (or Free with only this person, for a connection), and a model the token may call: the
  agent's own saved model; any connection of the person's when they are alone in the workspace; or, for the Overlay agent,
  any model they may use, because it also runs their chats and automations, which have their own. Overlay models that support zero data retention use
  it.
- **The server rebuilds each call** (`relay-call-options.ts`), because the token holder can send anything. It keeps
  messages, function tools and ordinary settings, and always sets an output limit (32,000 tokens, or the model's own if
  lower). It drops headers and call-level provider options, which could replace a saved key or the model or add
  fallbacks, and turns off provider storage for OpenAI and Azure. It refuses tools the provider runs (and tools
  named `tool_search` or `programmatic_tool_calling`, which the OpenAI SDK turns into provider-run items; a past call a
  model made up with such a name becomes `unavailable_tool`, so the thread keeps working), results in
  assistant messages, forcing one named tool, URLs and stored file ids. Files always reach an SDK as standard
  base64: SDKs read some other strings as stored file ids, and one writes bytes out as a long list of numbers. When an SDK is upgraded, check for new special names. Message parts keep only reasoning signatures, encrypted reasoning and item ids.
- **Overlay's models: paid, checked, charged after.** Only a paid workspace gets a token, and the relay checks again on
  every call (`privateModelAccessRefusal`, then `ensureProviderBudgetNotLow`): under 2% of the budget left refuses the call with
  a plain message and the turn ends with it; nothing is estimated or held. The reported usage is charged once to the
  workspace under `agent:<agentId>`, like the agent's cloud turns. Usage arrives only at the end, so the server finishes
  the call and charges it even if the computer disconnects or stops reading (`after`, 780 seconds at most). A call that fails or reaches that limit reports
  no usage and isn't charged, like a cloud call: a cost is never estimated. Stop ends a
  connection's call at once. On Free, Overlay's models are refused; keys saved on the computer and the person's own connections still run. The relay
  drops raw provider chunks and does not send back the provider's request or response bodies, and nothing about the
  call is stored or logged; only failures are logged, by error name.
- **Keys from the shell are offered, not taken.** Desktop setup lists model keys set in the login shell (`localSetup`,
  `internal/develop/desktop-web-shell.md`) by variable name and last four characters; *Use this key* checks one with
  the provider and stores it exactly like `setKey`.
- **Questions.** `harness_report_blocker` has no `execute`, so asking ends the turn; the person's answer (up to 32,000
  characters) becomes its result and the thread continues. Agents can ask in Ask and Auto. A reply continues once, when
  every question and approval in it has a response. Reloading clears answers that weren't sent. The sidebar doesn't show
  that a private thread is waiting, for approvals either.
- **A continued reply comes from its saved copy.** The page sends only decisions and answers (`approvals`, `answers`),
  never history or tool inputs. `answerReply` accepts them only for calls in the saved reply that are waiting. A question
  takes only an answer and an approval only a decision.
- **A new message instead of an answer** closes unanswered calls and says what is known about each (`closeOpenCalls`),
  because one unresolved call would make the model refuse every later turn. An answer or approval that wasn't sent
  doesn't count.
- **Plans** are optional and saved with the thread, in the `plan` column. It is added without a new database version, so
  hosts from before plans can still open the file. After compaction, an unfinished plan is added to the instructions
  word for word. A changed step keeps its status while the plan is unfinished. After a finished plan, a reused
  ID with another title means a new plan, so every step starts as pending. Deleting a thread clears its plan. Its command logs go before
  its database row, so if they can't be deleted, the next start tries again.
- **Versions.** The page sends `questions: true` only to a desktop app with both `threadQuestions` and
  `localThreadPages`. The app reports `threadQuestions` when its bundled host has `overlay-private-thread-questions` and
  thread pages. Otherwise agents aren't offered the tool.
- **Terminal sessions.** An approval or question ends the turn, so a thread's sessions stay open while one is pending. They stop, by force if needed, when
  a turn ends without one, on Stop during a turn, or when the thread is deleted or the host quits. Before stopping one, the host
  compares the process with the one it started (`process-identity.ts`), because after a session ends or the computer restarts, its
  process number can belong to another program. If it can't tell, it stops the command. One limit: when the whole host shuts
  down, a process that a finished command's leftovers started later can keep running, unless something older in its group remains. A thread never stops another's sessions.
- **Refused images.** If a provider refuses a request, it is sent once more without the images tools returned
  (`withImageRecovery`, using the same `tool-image-retry.ts` as the server).
- **Runs have no step limit.** A run ends when the model is done, on Stop, on an error or when it's stuck. Through
  Overlay's servers, the relay still refuses a call when less than 2% of the workspace budget is left, and the turn
  ends and says so. With the person's own key there is no Overlay budget to check, so only Stop, stuck-run detection and
  the provider's own limits bound it. A run can outlast its one-hour tokens
  (next rule).
- **Tokens are renewed during a turn, never extended.** `TurnAccess` (host `private-threads-access.ts`) holds a turn's
  model or tools token in memory. From 5 minutes before it expires, the next request first asks Overlay Desktop for a
  new one. Requests that need one at the same time share one renewal. The host sends only the turn's name and which
  token. `TurnRenewals` (desktop `private-threads-access.ts`) knows the person, workspace, agent and server from when
  the turn started. It asks with the app's own session, and a name in use can't be reused. Each token is new, is trusted for an hour at most by the
  server's clock, and goes only to the address the turn started with. It's never logged, saved or shown to the page.
  - *Checks:* renewing makes every check again that the first token needed. It also sends `renewal`
    (`src/server/private-threads/renewal.ts`), which checks that the same person is signed in, a paid workspace has at
    least 2% of its budget left and, for tools, the plan hasn't changed. A Free connection's model token (`free_model`)
    checks only the person, because Overlay charges nothing for it. A 401, 402, 403 or 404 answer ends the turn at once and shows
    the reason, even if the old token still works. Finished steps are kept. Switching to another workspace in the app
    doesn't end a turn or change whose it is; leaving the turn's workspace does.
  - *Nothing runs twice:* a POST is sent again, once, only when Overlay's own token check refused it with a 401. Both
    servers make that check before reading the request. The model relay's answer has `code: "unauthorized"`, and
    `/api/mcp` sends `error="invalid_token"`. After any other answer, or a lost connection, the request isn't sent
    again, because it may have run. If the new token is also refused, the turn ends.
  - *When Overlay can't be reached,* requests use the token until it expires and try to renew it every 30 seconds.
    After that, model calls end the turn, and Overlay tools return errors without running. A server without `renewal`
    answers 400, which counts the same way, so turns there still have one hour.
  - *Stopping:* Stop, quitting, signing out or the turn ending cancels a renewal, and a late answer is dropped.
  - A tools token refused while first connecting leaves the turn without Overlay's tools, as before.
- **A stuck run pauses and asks.** A run is stuck when its last 24 steps are one cycle of up to 6 steps with identical
  calls and results (`private-threads-progress.ts`). A cycle that checks a terminal command still running, or waits
  for one with `harness_wait`, gets 120 steps, about 20 minutes with the longest waits, because waiting for a silent build isn't being stuck. Any new input
  or result is progress. Only a new call id, key order, the order of parallel calls, `computer_exec`'s own start and
  end times and log path, and how long `harness_wait` waited are ignored; a time in any other result could be the change it waits for. So a run that repeats only
  while such a time changes, like a screenshot of a clock, isn't caught. The turn ends with a saved question. Any message starts a
  new turn and a new check.
- **Provider errors aren't printed.** The AI SDK prints a failed call whole, including the conversation it sent, so the
  host turns that off. The thread still shows the error's message, without anything that looks like a key.
- **Images are not kept.** A finished turn's screenshots and viewed images are dropped from the saved transcript and from what
  later turns send; the tool row stays and the model is told to take or view it again.
- **Stop and quit.** Stop aborts the turn; quitting or signing out stops runs, and the transcript keeps everything up to
  the last finished step. Signing out keeps threads on disk.
- **The conversation is never stored by Overlay.** With a key on the computer, a private turn sends its transcript only
  to the chosen model provider. With a provider connection or Overlay's models, each call (messages and any file
  contents the agent sends) passes through Overlay's servers to the provider and is not stored, unless the person turns
  Sync on (below). Settings → Desktop → Model keys and desktop setup say so.
  Overlay tools are called over `/api/mcp` with the arguments of each call; the page never holds the token, and the
  desktop sends it only to its own server's `/api/mcp`. Without a token (signed out, offline) the turn runs with this
  computer's tools only.
- **Which Overlay tools.** The agent's own tool grant, minus what a thread on this computer can't show or run
  (`PRIVATE_THREAD_WITHHELD_TOOL_IDS` in `src/shared/mcp/access.ts`: generated UI, drafting skills and
  automations from the chat, assignments). Posting, creating or changing agents, moving, archiving and restoring ask
  first (`PRIVATE_THREAD_ASK_FIRST_TOOL_IDS`, matched by the host's `OVERLAY_TOOLS_THAT_ASK`). Only a host that
  asks sends `x-overlay-asks-first: 1` (`ASKS_FIRST_HEADER`); without it the server withholds those tools
  (`withAsksFirst`), so an older Agent Host never runs them unasked. With memory on, the
  token's instructions carry the agent's memories (`buildMemoryContext`) and the memory tools join; the composer's
  memory switch turns both off for the turn (`memory: false`, sealed in the token as `mem:0`). Paid workspace: the whole grant, charged to the workspace like any agent
  turn. Unpaid workspace with only this person: the free tier (`src/shared/billing/private-thread-allowance.ts`),
  memory, files and notes, tasks, skills and web search; memory and file search match words only, because without
  budget for embeddings `convex/knowledge/knowledge.ts` stores chunks without them and searches by text; storage is the person's free amount
  (`FREE_PLAN_STORAGE_BYTES`, 1 GB) and memories are unlimited; web searches (each query of a batch, each deep search or page fetch) count
  against 50 a month per person in `privateThreadAllowances`, counted before they run, and the tool says so plainly
  at the limit. Unpaid workspace with other people: no Overlay tools.
- **The person's own Chrome.** The same `chrome_browser` tool and channel as a cloud thread (`src/server/mcp/private-thread-browser.ts`),
  in a paid workspace, whatever extension version is installed. Without a connected browser its result says what to turn on, and never to use
  the screen or `computer_browser` instead. The token names the turn (`dr`, `run`) only when a signed-in session asked for it, and only such a
  turn gets the tool. A renewed token is a new run, so "Allow once" is asked again. The thread's id isn't sent, so tabs are kept per
  agent. Only a host that asks before typing and confirmed clicks sends `x-overlay-asks-browser: 1` (0.16.0 and later); for
  older hosts the server refuses those actions. When Chrome is connected directly to Desktop (extension 0.7.0), that tool is
  used instead.
- **Local MCP servers.** Added by hand in Settings → Desktop → MCP servers on this computer (a command line split
  without a shell, plus `NAME=value` lines) or imported from Claude Code, Codex, Claude Desktop, Cursor or Gemini CLI
  (desktop setup and Settings → Import). They belong to the computer, like model keys. A turn gets them only when the
  agent's grant includes MCP servers (`capability:mcp`): the page sends `agent.localMcp: true` and the desktop app adds
  every server, with its environment values from the keychain and the login shell's `PATH` (where `npx` and `uvx`
  live) unless the server sets its own. Servers start with only the basic environment (home, user, `PATH`…) plus their
  own values, in their folder or the home folder. Tools are named `<server>__<tool>`, static tools so the page shows
  the same tool and approval rows; in Ask mode every call asks first, since a local server can do anything its command
  can. A server that fails to start is left out of the turn and named in the model's instructions, with the end of its
  error output and its environment values hidden. The page never receives environment values; `check` starts a server
  and returns its tool names. Importing again updates the same server (by scan item, or by identical command,
  arguments and folder) and adds the imported environment values to the ones it has.
- **Analytics and error reports never get a private thread ID.** IDs are random, but one could be tied to a person.
  - *Vercel Analytics and Speed Insights* get the route with its IDs and workspace removed
    (`/app/w/:workspace/agents`), on first load and in-app navigation. Every query value and hash is dropped, except
    `utm_*` values on pages outside the app. `cleanVercelEvent` cleans the address. `VercelInsights` sets the route,
    which `beforeSend` can't change. The script adds referrers by itself and skips ones from this site. Our
    `Referrer-Policy` gives other sites only our origin, and an event whose outside referrer has a private ID is dropped.
  - *PostHog* gets the same addresses on every event and on saved person details, plus the referring site without its
    page (`cleanPostHogEvent`). Browser feature flag requests are off: they send the visit's first address without
    calling `before_send`. Flags are checked on the server. Session replay, heatmaps and dead click capture are off in
    the desktop app, because replay records the text on the page. PostHog's own settings can't turn them back on.
  - *Sentry* removes private IDs from errors (web, server and desktop) and from web and server performance data, which
    skips `beforeSend` (`sanitizeSentryTrace`). It also drops element labels from performance data, because a thread's
    row is labeled with its title. Errors already left out breadcrumb messages.
  - *Still sent:* the page address, including the private ID, goes to Overlay's web host in requests to load the page
    and in-app page requests. Requests to the same site, including the ones that send Vercel's data, also have it in the
    `Referer` header. Host logs may keep both. `strict-origin` would shorten that header, but
    `workspace-route-scope.ts` uses its path to find the workspace for requests without the workspace header, such as
    images and downloads. Native desktop crash dumps, sent only with diagnostics on, contain app memory, which
    redaction can't clean.
- **Memory is the person's.** Tool saves from a private thread go through the outside-app path, which saves to the
  person, not the workspace; nothing is extracted from a private conversation automatically.

## Coding tools

- **`computer_search`** runs ripgrep with arguments the host builds (`--no-config`, never `--pre` or `--search-zip`,
  which start other programs), inside the thread's folders, with a minimal environment. That is why it needs no
  approval while `computer_exec` does. It uses the pinned `rg` once installed (`search-tools.ts`), else `rg` on PATH.
- **`computer_check`** finds the nearest `package.json` and runs that project's own `typescript/bin/tsc --noEmit` and
  `eslint/bin/eslint.js --format json` with the host's Node.js, then keeps only problems in the files asked about
  (by default, the files this turn wrote or edited). TypeScript errors elsewhere are counted, not listed; at most 100
  are returned. ESLint configs and TypeScript plugins are project code, so Ask mode asks first.
- **`explore`** runs `generateText` on the thread's model with only `computer_read_file`, `computer_list_files` and
  `computer_search`, and returns its answer. It never sees the conversation, can't start another explorer, makes at
  most 25 model calls or reads about 400,000 characters, and three run at once per turn. Its calls are the turn's:
  same key or Overlay connection, same Stop.
- **Cloud agents** don't get these: they already have `harness_delegate` for sub-agents and run `rg` and `fd` through
  `computer_exec`.

## Undo

- **What is kept.** Before a turn first writes or edits a file through `computer_write_file` or `computer_edit_file`,
  the host copies it (up to 10 MB, 500 files a turn) into `checkpoints/` in its state folder, and records the file's
  SHA-256 after each change. The turn's first change replaces the thread's previous checkpoint, so only the latest
  turn that changed files can be undone. Deleting the thread deletes its copies.
- **Undo** (`checkpoint` and `undo`, desktop `localThreads.checkpoint` / `localThreads.undo`, capability
  `threadUndo`, host feature `overlay-private-thread-undo`) puts back a file only if it still holds what the turn left,
  and removes files the turn created. Anything changed since is left alone and reported. It refuses while the thread
  runs, and does nothing the second time.
- **Not covered:** changes made by shell commands, terminal sessions or other programs. The confirmation says so.

## Testing

- Host: `bun run test:agent-host` (Node 24 or newer on `PATH`) runs `private-threads.test.ts` with a mock model:
  tool call and saved transcript, approval then run, Stop, owner isolation, request validation, Overlay tools joining
  a turn and closing, a turn without them, compaction and the saved summary, quitting mid-turn and reopening,
  images dropped, file edits, refused images, typed input approved and denied across turns, and the tool list and approval rules per platform. `private-threads-local-mcp.test.ts`
  runs the fixture stdio server `src/fixtures/local-mcp-server.mjs`: start and tool list, approval in Ask mode, one
  process shared by turns, idle stop, restart on change, stop on removal and quit, start failures with hidden values.
  `private-threads-store.test.ts` covers updating older databases (including ones from before plans, a failed update and going back to an
  older host), page edges, equal times, oversized messages, one write per save, activity, search (also before
  indexing finishes), large messages in pieces, reading back and deletion. `private-threads-progress.test.ts` covers stuck runs, polls, long waits
  and continuing after a pause. `private-threads-turns.test.ts` covers sends without history, forged, stale and repeated approvals, ownership
  on every call, batched summaries, recalling message 1, long replies in parts and resumed deletions.
  `private-threads-model-sources.test.ts`
  covers turns on a connection and Overlay's relay (streamed and generated calls, the token, refusals).
- Analytics and error reports: `VercelInsights.test.tsx` (the real components on first load, in-app navigation and a
  marketing page), `analytics-privacy.test.ts` (Vercel and PostHog addresses and referrers), `sentry-sanitize.test.ts`
  and the desktop's `telemetry-redaction.test.ts`.
- Relay: `src/server/private-threads/model-relay.test.ts` (token kind, streamed and generated calls, one charge,
  refusals without charge, connections without charge or fallback, paid access before credentials, Free connections allowed and Free hosted models refused, a token limited to
  its agent's own model, charging after a disconnect, and hostile calls checked against the real provider SDKs) and the bridge protocol's `private-model-relay.test.ts` (the wire format).
- Web: the tests in `private-threads/` cover the window from the newest message to the first and back, the stream for
  each part (using the AI SDK's own chat), old and new desktop contracts, and activity. `shortened-messages.test.ts`
  uses the host's own splitting and checks that showing everything gives exactly the saved message.
- Token renewal: the host's `private-threads-access.test.ts` uses a fake clock and server, whole turns through the real
  relay client and the real MCP client, and counts every model and tool call. The desktop's has the same name and covers whose turn
  it is, refusals and cancelling. `src/server/private-threads/renewal.test.ts` covers the account, plan and budget.
- Server: `McpAccessService.test.ts` (the token), `private-thread-allowance.test.ts` (the free grant) and
  `convex/privateThreadAllowances.convex.test.ts` (the monthly counter).
- Free tier on This computer: a workspace that never set up billing gets the free connected-computer limits (one
  computer) instead of failing (`bootstrap.ts` `policyLimits`).
- Desktop: `bun run typecheck` and the contract tests; `local-mcp-servers.test.ts` (values only in the keychain,
  importing again updates) and `local-setup.test.ts`. For a dev build with an unpublished host, bundle the host
  (`esbuild packages/overlay-agent-host/dist/cli.js --bundle --platform=node --format=esm --outfile=<dir>/cli.mjs`)
  and start Electron with `OVERLAY_DESKTOP_DEV_HOST_CLI=<dir>/cli.mjs`.

The local host separates inline follow-up prompts from the visible response before streaming. It saves them in the final text part’s provider metadata and removes them from the next model input. Existing hosts without this support show no suggestions.

## Media calls

The private model relay corrects media function names in both streamed and complete model replies before the computer dispatches them. It never adds a grant or rewrites provider-executed calls.

## Media follow-ups

The model relay replaces paired failed native image and video calls with a failure note in the model prompt only. The local transcript stays intact. Unmatched provider calls remain invalid. A new unsupported native call ends with a retry message and never starts a second paid job.

## Synced copy notice

Keep side padding outside the width cap. The continuation button wraps based on the conversation pane so opening either sidebar preserves both gutters.
