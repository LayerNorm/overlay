# Tools agents and chats can use

Every surface builds its tools through one pipeline (`prepareActTooling`, `src/server/app-api/v1/conversations/act/tooling.ts`), then narrows them. Overlay's own tools are defined in `src/server/tools/tools/build.ts` and registered in `packages/overlay-tools-core/src/policy.ts` (`OVERLAY_TOOL_IDS`); an agent holds them through **tool groups** (`src/shared/agents/tool-groups.ts`).

The + menu's **Web search**, **Computer browser** and **Generate media** ask for a tool; they never add to an agent's grant. In agent threads the request is added to the run's instructions (`agentToolRequestsPrompt`). In personal chat, Computer browser and Generate media also offer their tools for that turn, and workspace policy is still applied on every step.

## Overlay tools, by group

One toggle per thing a person would recognise. Reading and writing the same kind of thing share a group (files and notes are both workspace files), as do images and video, and asking and editing agents. Access levels that need a read-only cut, such as outside-app Read only, list read tools explicitly (`READ_TOOL_IDS` in `src/shared/mcp/access.ts`) instead of relying on group boundaries.

| Group | Tools |
| --- | --- |
| Memory | `search_memory`, `search_messages`, `list_chats`, `read_chat`, `save_memory`, `save_memory_batch`, `update_memory`, `delete_memory` |
| Files (files, folders and notes; read and write) | `search_knowledge`, `search_in_files`, `list_files`, `read_file`, `write_file`, `create_folder`, `move_file`, `move_to_workspace`, `archive_item`, `restore_item`, `list_notes`, `get_note`, `create_note`, `append_to_note`, `replace_note_section`, `edit_note`, `update_note`, `delete_note` |
| Tasks | `list_tasks`, `get_task`, `create_task`, `update_task`, `comment_on_task`, `archive_task`, `restore_task` |
| Skills | `list_skills`, `find_skills`, `load_skill`, `search_skill_registries`, `save_skill`, `draft_skill_from_chat` |
| Apps | `list_apps`, `get_app`, `save_app`, `update_app` |
| Automations | `list_automations`, `draft_automation_from_chat`, `create_automation`, `update_automation`, `pause_automation`, `delete_automation` |
| Media generation | `generate_image`, `generate_video`, `generate_video_with_reference`, `animate_image`, `apply_motion_control`, `edit_video` |
| Data and APIs (paid; see `monid.md`) | `search_apis`, `inspect_api`, `run_api`, `save_api_file`: find and run third-party endpoints without side effects through Monid, including ElevenLabs speech and other generators, billed to the workspace per run |
| Cloud computer (paid, opt-in) and Local computer (the person's own, in local threads) | `computer_exec`, `computer_read_file`, `computer_write_file`, `computer_edit_file`, `computer_view_image`, `computer_list_files`, `computer_open_url`, `computer_screenshot`, `computer_input`, `computer_ui` (the person's Mac only), `computer_browser`, `computer_terminal`, `computer_publish_file`, `computer_recording` |
| Your browser (the person's own Chrome, through the extension) | `chrome_browser` |
| Agents | `list_agents`, `ask_agent`, `read_agent_reply`, `post_message` (see `agent-to-agent.md`), `create_agent`, `update_agent` (offered to outside apps only at Admin), `resolve_assignment` (only in the Chief's native Harness run; withheld from connected agents and outside apps) |
| Chat only | `present_generated_ui` (renders a draft or connect card in the chat) |
| This thread (every cloud run in a conversation, never granted; see `thread-memory.md`) | `search_thread_history`, `read_thread_history` |

Not tool ids but granted as capabilities:

- **Web** (paid): `web_search`, `deep_search`, `web_fetch`. On the free plan they exist as stubs that answer "needs a paid plan".
- **Connected apps** (`integrations`): the connector provider's meta-tools (Composio: search tools, execute tools, manage connections), named by the provider at run time. They act through the person's connected accounts, and, when the workspace has linked its own accounts, a `workspace_`-prefixed copy acts through those.
- **Your MCP servers** (`mcp`): `search_mcp_tools` and `call_mcp_tool`, which stand in for every tool on every MCP server the person connected. A server's policy can require approval per tool. A result is shortened only past 400,000 characters; agent runs keep a large result as a private artifact the agent can page.

Interactive browsing runs inside the bound Computer through `computer_browser` and
`computer_open_url`, with the same workspace admission, machine billing, visible
desktop and approval policy as other Computer actions. There is no separate
browser provider or natural-language browser-session tool. The Browser composer
request selects these Computer tools; it cannot bypass Computer availability or
approvals. Old saved browser-only grants do not automatically gain Computer
permissions.

`computer_ui` uses apps on the person's Mac through their accessibility tree (agent-desktop in the Agent Host; see
`local-computer.md`). The agent takes a `snapshot` of one app or window (or uses `find`), then acts on a ref from it:
`click`, `type`, `set_value`, `select`, `toggle`, `expand`, `collapse` or `scroll`; `press` sends keys, and `apps`,
`windows`, `focus` and `launch` find and open apps. Ref actions don't move the pointer or take focus, and `launch` opens an app without bringing it forward;
agent-desktop's own cursor shows each action on screen. Typing, values and
keys need approval in Ask. A click, choice or switch on a control whose name looks like sending, posting, buying or
deleting is held until the agent passes `confirm: true`, which then needs approval like a risky `computer_input`
click. Trees are marked as untrusted for the model and never logged. Without a target it goes to the Mac; on a cloud
Computer it answers `not_available_here`. It joined the computer groups through `LATER_GROUP_MEMBERS`. When a tree is
empty or unclear, `screenshot` pictures that one window and `click_at`, `scroll_at` and `drag_at` act on a point in it, and `type_in` and `press_in` type into it, all in the background.
`computer_screenshot` and `computer_input` come last, because they take over the pointer and keyboard.

Every `computer_*` tool except `computer_recording` and `computer_ui` also runs on the user's own connected Mac (Settings →
Desktop → This Mac) through its Agent Host. Each takes an optional `target`:
`local` for the Mac, `cloud` for the cloud Computer; without one a bound cloud
Computer is used and the Mac is the fallback. A connected Mac also makes the
computer tools available in personal chat. Approvals are the same on both;
automations never use the Mac, and only the person who approved the Mac can use
it. See `local-computer.md`.

`chrome_browser` uses the person's own Chrome through the Overlay extension (`chrome-extension.md`). It is offered in
personal chat while their browser is online or when they ask for "my browser" or Chrome, and to agents holding the Your browser group (new agents by default;
older full-toolbox agents that still list the retired browser tool gain it through `LATER_GROUP_MEMBERS`; for others, turn the group on). Only the person who connected the browser can use
it, and only for a request they sent themselves from a signed-in session. Rooms others can read, automations
(agent-owned too), agents asked by other agents, Work tasks, Slack, API keys and outside apps cannot use it. Rooms,
automations in chat, outside MCP clients and private threads are not offered the server tool. Every server call is checked again from the saved
message or run (`browserRefusal`, `directRequestAt`); anything that cannot prove where it came from is refused. Typing, choosing, keys, uploads, and clicks and drags with
`confirm: true` need approval when permissions are Ask. Separately, Chrome asks before each new site, and no server
setting skips that.

Local threads with the Your browser grant use `OverlayChrome__chrome_browser` over the Agent Host’s
local MCP transport. Desktop binds the tool to one turn and one connected profile. It omits it on
ambiguous connections or when all 20 server slots are used. Ask mode asks for every call. Tab and
element actions use the extension's normal site permissions. Screenshots, drag and uploads are not
offered locally.

When `local` can't be used, the tool result says why so the agent can tell the
user what to change: the Mac is offline (with when it last checked in; the
desktop app can be open with This computer turned off after a restart or
sign-out unless "Let agents run threads on this computer" is on), it is connected with
computer control off, or no Mac is set up. Each result also says the agent
thread's Computer panel (labelled "Cloud computer") shows the cloud machine,
never the user's Mac.

`computer_recording` records the cloud Computer's screen as proof of work (cloud
only; the Mac returns `recording_unsupported`). `start` begins one recording per
Computer (ffmpeg, up to 30 minutes or about 95 MB); `annotate` adds a timestamped
note with a status (`setup`, `step`, `pass`, `fail`) that becomes an MP4 chapter,
and is refused once the capture has hit its limit; `stop` finishes the MP4, saves it
to Files and returns a pass/fail summary, chapters and a `downloadUrl`; `status`
reports the active recording. Recordings are private: personal Files by default, or
workspace Files when asked or in a room others can read (the same rule as
`computer_publish_file`). It publishes under its own grant, so an agent given only
`computer_recording` (plus `write_file`) can save its recordings. `stop` with
`public: true` also creates a public share link; that needs approval in Ask
(`approval_required` where there is no approval UI) and is refused when the
workspace turned public links off. The Computer keeps the newest five stopped
recordings and deletes the raw capture once the MP4 is written.

### Files and typed input

The rules are in the bridge protocol (`computer-files.ts`, `computer-tools.ts`), shared by cloud threads and private threads.

- **`computer_read_file`** returns up to 256 KB, or the lines chosen with `startLine` and `lineCount`. It returns a
  `revision` (the SHA-256 of the whole file) only for a complete UTF-8 file of up to 256 KB.
- **`computer_edit_file`** replaces exact text in one existing file. It needs the revision the agent read, and returns
  the next one. Edits match the original text and save together or not at all. The computer checks the revision again
  just before saving, so a stale or repeated edit gets `stale_revision`. It needs no approval, like `computer_write_file`,
  and shares its per-file lock. The lock covers only these tools: another program can still save in the brief gap before the rename.
- **`computer_view_image`** shows the model a PNG, JPEG, WebP or GIF of up to 512 KB, 8,000 pixels per side and 40
  million pixels. It checks the file's contents and structure, not its name, and doesn't decode the pixels.
- **`computer_terminal`** takes typed input in sessions started with `interactive: true`. Each `write` sends up to 512
  bytes, says whether to press Enter (`submit`, required, because some models drop a final newline), and names the session's `inputOffset`, so a repeated write gets `stale_input_offset`. In Ask, every write needs
  approval. `read` can wait up to 10 seconds (`waitMs`).
- **Older Agent Hosts** get `edit_unsupported` or `terminal_input_unsupported`, and nothing is sent to them. There is no
  fallback to a whole-file write or to another computer.

Searches use `rg` in `computer_exec`, so there are no grep or glob tools for cloud agents. Every computer has `rg`
16.0.0 and `fd` 10.5.2: the Agent Host downloads the pinned, checksum-checked release builds into its state folder, and
a cloud Computer does the same in `~/.local/share/overlay` on its first command (`search-tools.ts` in the bridge
protocol). Both go at the end of PATH, so a person's own copy wins, and a failed download only leaves them out. Every
agent command also gets `AI_AGENT=overlay`, the variable `@vercel/detect-agent` checks, so programs can tell an agent
runs them. Private threads also have a read-only `computer_search`, `computer_check` and `explore`
(`private-threads.md`).

### Command output

The rules are in the bridge protocol (`command-output.ts`), shared by the server and the Agent Host.

- **Both ends are kept.** `computer_exec` returns the start and end of long output and marks the gap. The end gets two
  thirds, because failures usually come last. Both streams share one limit. Cloud Computers return up to 8,000 characters by default when the longer output can be saved. Private threads on This Computer also default to 8,000 characters. Synced threads using a connected local computer default to 40,000. Use `maxOutputChars` (2,000 to 56,000) to request a different limit.
- **The full log stays on that computer.** When output is shortened, `outputPath` is the saved log (up to 10 MB, newest
  20, at most about a day; hosts remove expired ones at startup and every hour). A log that can't be saved never fails the command. Cloud logs are in
  `/tmp/overlay-computer/command-output` and go when the machine stops. Hosts keep theirs in their state folder, and
  `computer_read_file` can read one by its exact path. Deleting a private thread deletes its logs.
- **Only agent commands are shortened this way.** Agent commands sent to a local host include a limit. Without one,
  a host returns the first 256 KB of each stream and saves no log. Overlay's own commands rely on that: a folder listing
  ends with a marker, so a cut one is never mistaken for a whole one. Keeping its end would make the missing files look
  deleted. A listing marked `truncated` never deletes files or copies a folder, even if its marker arrived.
- **Older hosts** (no `exec_output` feature) aren't sent `maxOutputChars`. They still cut off the end past 256 KB, and
  the server shortens what they return.
- **Saved replies and later turns** (`command-output-value.ts`): the copy stored with a reply (4,000 characters) and the
  history sent to later turns (20,000) shorten only stdout and stderr. Both ends, the exit code and `outputPath` stay.
- **Saved results** (`artifact-context.ts`): excerpts of large results also keep both ends. Large results from the
  latest step stay in full while they fit 16,000 tokens together, whichever finished last.

### Control tools in the instructions

`buildAgentSystemPrompt` tells agents to use only the tool names it lists, so it lists `HARNESS_CONTROL_TOOLS` too. When
they were missing, some models refused `harness_wait` as unavailable. This only informs the model; it grants nothing.

`harness_update_step` also accepts `updates` for two to sixteen ready transitions. It applies them in order
using the same dependency checks and durable operation records as individual changes. If one fails, earlier
updates remain applied and the tool reports the failed step.

### Prompt caching and completion

The current goal and plan are sent once in the working context. If the latest user message in the model
prompt exactly matches the goal, the working state points to it. Successful plan tool results use compact
confirmations in the provider prompt. The full plan and observations remain available.

Hosted Sol response calls keep authorized tool definitions on steps with tool calling disabled. Direct
OpenAI Responses also supports restricting a nonempty callable subset. Set
`OVERLAY_HARNESS_OPENAI_STABLE_TOOLS=1` for a gateway that supports the same restriction.
Direct OpenAI Responses uses explicit Sol prompt-cache boundaries. Set
`OVERLAY_HARNESS_OPENAI_EXPLICIT_CACHE=1` for a compatible gateway. Zero-data-retention requests
use implicit Sol caching.

After substantial tool work, the existing completion pass checks the requested entry points and independent
failure cases together. It reuses observations that still cover the result. User approvals and real
clarifications still use the normal wait flow.

### Waiting

`harness_wait` (`run-wait.ts`) waits without using model calls, for up to an hour per call or until a
`computer_terminal` session ends. It is a control tool, so every cloud run has it; private threads have it too.

- **In the cloud** it is a durable sleep. At least once a minute it renews the run, checks access again and notices
  Stop, so a finished job can take up to a minute to be noticed. Job checks need `computer_terminal` and the same fresh
  authorization as the tool. `target` names the computer the session runs on.
- **It never wakes a computer.** `computer_terminal` `status` uses `peek`, which runs nothing unless the provider says
  the machine is running. A stopped computer returns `computer_stopped`. A check doesn't count as activity.
- **Cost.** A running session keeps its cloud Computer on, as before. So does a live run, even one waiting only for a
  time, and the machine is charged for as usual.
- **On a Mac** each terminal session holds `caffeinate -i` until it ends, or for 12 hours at most. The screen can still
  turn off, and closing the lid still sleeps. A sleeping Mac can't be checked, so the wait goes on until its time is up.

## How tool calls appear in chat

Rows describe what a call did, built from its input and result by `describeToolCall`
(`packages/overlay-chat-core/src/tool-call-description.ts`): "Ran `npm test`", "Read
`auth.ts:1-50`", "Searched `src` for “x”", "Edited `a.ts` +20 −6", "Created `report.mp4`".
Only simple, unpiped `rg`/`grep`/`cat`/`sed -n`/`head`/`tail`/`ls`/`find` commands are
summarized; everything else is "Ran" with the first line of the command. Secret-looking values
in commands are hidden on screen only. Results that feed this:

- `computer_write_file` returns `created` and `linesAdded`/`linesRemoved` (read before the write;
  omitted when the old file is over 1 MB or unreadable).
- `generate_image`, `generate_video` and `animate_image` return `fileId` and `url`
  (`/api/v1/files/<id>/content`) next to `outputId`.
- Files a turn creates (`write_file`, `create_note`, `generate_*`, `computer_publish_file`, `computer_recording`) render
  as cards after the reply unless the reply already embeds them.

## Scope on list tools

`list_notes`, `list_files`, `list_skills`, `list_automations`, and `list_tasks` take an optional `scope`: `personal` (only yours),
or `workspace` (shared with the workspace). `list_tasks` also accepts `archived: true` to find archived Work tasks for
`restore_task`; it can return archived tasks of any status, filtered by resolved scope. Shared rooms remain Workspace-only.
With `archived` omitted, `list_tasks` returns active tasks. Other list tools return active items only. When `scope` is omitted
(and `archived` is omitted for `list_tasks`), the list tools return everything active the caller can read, which includes
what other members shared with the workspace but never their personal items. `list_files` is newest first and takes `query` to find
a file by name, which is the only way to find video, audio and images that have no text. Skills the workspace shares are also
in the skill directory every agent gets, and `search_mcp_tools` / `call_mcp_tool` reach MCP servers members shared with
the workspace: the server runs with the credentials connected for it on Overlay's servers, so a member's agent sees only
the server's name and tools, never the secret. Moving a server to the workspace leaves the mover's sign-in behind; it is
off until connected for the workspace (older shared servers keep theirs, see `mcp-access.md`). A personal connector never
moves to the workspace; the workspace connects its own account. Connectors work differently: the workspace has its own accounts for the same connectors (Extensions → Workspace → Connectors), held by a workspace entity at the provider (`ovws_<workspaceId>`), separate from every member's personal accounts. When a workspace has any, its agents get a second set of connector tools named `workspace_<tool>` that act through those shared accounts, beside the person's own tools; each describes whose accounts it uses. Only Composio supports this; the Executor provider stays personal-only.

## Rooms others can read, and workspace automations

An agent summoned in a room others can read does not bring the person's private reach into it. A room is shared when more
than one person is in it, or when it is a channel anyone in the workspace can read; a chat between one person and an agent,
and a private channel with one person (including every personal channel, which can never take a second person), are
not. A workspace automation's thread counts the same way: the automation runs
for the whole workspace, so it gets workspace reach only, whoever created it (`workspaceAutomationForThread` in
`convex/lib/roomAudience.ts`; an archived one keeps the scope it was archived from). The server decides this from the
conversation (`conversationAudienceIsShared`, read through `src/server/agents/shared-room.ts`, fail-closed: if it cannot
read the room it treats it as shared); agentless automation runs re-read the automation's scope on every step
(`resolveAutomationSourceGrant`). In a shared room or workspace automation:

- **Loaded automatically** (`buildAgentTurnContext`, `ActContextService.loadTurnContext`): the person's memories and memory
  profile and their personal skills are not loaded; retrieval reads only what the workspace shares (`workspaceOnly`).
- **Searches** (`search_knowledge`, `search_memory`, `search_messages`) send `workspaceOnly`: nothing private is returned,
  not even the person's own. Files in Workspace are searched (indexed once for the workspace, `fileChunkOwner`); personal
  and archived files are not (`chunkVisibleToSearch`).
- **Models**: only workspace provider connections and hosted models; a personal key or subscription is refused
  (`assertUserCanUseByokModel` with `workspaceOnly`).
- **Memory saves**: what an agent learns there is workspace knowledge (`memoryOwnerForPlace`); an agentless workspace
  automation saves under the workspace chief (`workspaceChiefMemoryOwnerId`).
- **Lists** (`list_files`, `list_notes`, `list_skills`, `list_automations`, `list_tasks`) read the Workspace scope whatever `scope` was asked.
- **Not offered**: `list_chats`, `read_chat`. `search_in_files` searches only Workspace files and Personal ones the person included.
- **Connected apps**: only the workspace's (`workspace_…`) tools; the person's own accounts are not offered.
- **MCP servers**: only the ones shared with the workspace.

- **By id** (`read_file`, `write_file`/`move_file` on an existing file, `get_note` and every note edit, `delete_note`,
  `get_task`, `update_task`, `comment_on_task`, `update_automation`, `pause_automation`, `delete_automation`): only
  Workspace items; a Personal one is refused with a message the model can relay (`refusesRoomItem`).
- **Creates** (`write_file`, `create_folder`, `create_note`, `create_task`, `create_automation`, and the image and video
  tools' saved outputs): always Workspace (`roomCreateScope`). Elsewhere they take an optional `scope`, Personal by default. `save_skill` saves nothing: an
  unreviewed agent-written skill would steer every agent.
- **Computers**: only the agent's own cloud computer, never a person's Mac or personal cloud computer, and no fallback
  to a Mac (`computerInstanceFor`); the Local computer tools are not added.
- **Asking agents**: a person's creator-only agents and their Personal Chief can't be asked (`ask_private_agent`),
  decided on the server from the asking conversation. An asked workspace agent's run inherits the restriction through
  its assignment.

- **Move, archive, restore**: `move_to_workspace` is refused (sharing a Personal item is its owner's call, made outside
  the room); `archive_item` and `restore_item` send `workspaceItemsOnly`, so Convex refuses a Personal item
  (`workspace_items_only` in `scopeMutations`).

Every search hit (`search_knowledge`, `search_memory`, `search_messages`) and every file, note and task in a list or
read carries `scope: personal | workspace`. Files and notes also carry `owner` (`you`, or the creator's name when they
are a member; `ownerNamesFor`, one lookup per result list) and tasks `createdBy`, so the model can say "Maya's note".

- **Including a Personal item on purpose**: a document the person attaches, or a note, file or automation they @-mention, in their
  room message is stored on the message (`includedItems`, at most 10, human authors only) and named to the agent in an
  `<included_personal_items>` block. For the turn that message starts, by-id reads and edits may reach those items
  (`includedItemIds` on the tool options, checked in `refusesRoomItem`); lists and searches stay Workspace-only, and no
  other Personal item is reachable. The harness re-reads the message on every tool step (`loadRoomTurnContext`).

## Move, archive and restore

`move_to_workspace`, `archive_item` and `restore_item` (`src/server/tools/tools/scope-executes.ts`) do what the item
buttons do, through `POST /api/v1/scope` under the person's own rules: only the creator moves, moves are one-way, archive
and restore need edit rights. `resource` is `file` (files, folders, notes, outputs), `skill`, `automation` or `task`.
Convex applies the person's own rights to every kind. They are offered only when the person's own message asks to share,
archive or restore (`isExplicitScopeRequest`), and belong to the Files group (`LATER_GROUP_MEMBERS` keeps saved grants).
They are request-only (`REQUEST_ONLY_TOOL_IDS`): an agent's grant does not offer them on its own, so an agent turn,
automation or Slack reply gets them only when that turn's message asks. Outside apps and private threads never get them
(`MCP_EXTERNAL_WITHHELD_TOOL_IDS`): the scope API checks the person's rights, not an app's access level, and these reach
automations. Archiving or restoring a folder carries only the contents the caller could change on their own (rows they
can edit, and in a workspace context only Workspace rows). `list_files`, `list_tasks`, `list_skills` and `list_automations` take
`archived: true` to find an id to restore; in a room the archived list keeps to Workspace items.
Outside apps at Read and write get them with the Files group.

## Who gets what

| Surface | What it gets |
| --- | --- |
| **Personal chat** | The same pipeline, narrowed by what you ask: a base set (knowledge, memory, notes read, skills, and Data and APIs on paid plans when Overlay has a Monid key) is always there; writes, files, browser, video, and automations appear when the request calls for them (`exposure-policy.ts`), plus web and connected apps by plan. Free plan: paid tools are stubs. |
| **Overlay (native) agent** | Its grant (groups it was given, `allowedToolIds`) intersected with deployment, account, and project policy. A grant only narrows. New agents get every group except Cloud computer. The Local computer group (`capability:local_computer`) holds no tool ids of its own: it gives the computer tools to a thread its owner set to run on their own computer (`localThreadComputerToolIds`, `internal/develop/thread-folders.md`). It is never exposed over MCP. |
| **Threads on this computer** (Overlay Desktop) | The Agent Host runs this computer's tools itself (`internal/develop/private-threads.md`). It gets Overlay tools over `/api/mcp` with a one-hour private-thread token (`internal/develop/mcp-access.md`). Paid workspace: the agent's grant minus `PRIVATE_THREAD_WITHHELD_TOOL_IDS`, with memory unless the turn turns it off, charged like any agent turn. Unpaid workspace with just this person: the free tier, narrowed to memory, files, notes, tasks, skills and web tools, with `web_search` queries, `deep_search` runs and `web_fetch` pages counted against 50 a month per person (`privateThreadAllowances`). Paid-only tools are absent there, not stubs. Unpaid team workspace: no Overlay tools. When the grant includes MCP servers, the person's local (stdio) MCP servers on that computer join too, as `<server>__<tool>` tools that ask before each call in Ask mode. The model itself is the person's key or plan, or Overlay's metered models in a paid workspace; none of that changes which tools the thread gets. |
| **Outside AI apps** (ChatGPT, Claude, Cursor…) | The same tools through `/api/mcp` at the access level the person chose (below), minus agent editing below Admin, the `draft_*_from_chat` tools, `present_generated_ui`, the move/archive/restore tools, computer tools, `post_message`, and `resolve_assignment`. |

## Native agent permissions

Overlay agents use Ask by default. Ask requires approval for typing, consequential clicks, computer commands, command starts, selected connected-app actions and MCP tools whose server policy requires approval. In contexts without an approval UI, those actions return `approval_required`. Auto skips those approval gates for the agent, including automations; MCP tools denied by server policy remain denied. Personal chats without an agent always use Ask. Connected-agent permission values remain owned by the connected harness.

Connected-agent MCP calls revalidate the current session and execution generation before running,
including after a human approval wait. Start-command credentials keep their original scope, grant
and absolute expiry when rebound to a replacement attempt. Stale attempts cannot create approvals
in the replacement session. Legacy unfenced grants work only before an attempt has been replaced.

New connected hosts bridge MCP form elicitation to that same Overlay card. The original tool
call resumes over SSE after a decision; reconnects return the cached exact result. Client-supplied
form answers cannot approve themselves. Auto/Bypass applies to the machine runtime; it does not
override an owner-required Overlay tool policy. Ordinary granted tools run without an extra card.
Older hosts retain the legacy retry flow until upgraded.

## Outside-app access levels (`src/shared/mcp/access.ts`)

An outside app that joined the workspace as an agent (`mcp-access.md`, "Joining the workspace as an agent") keeps its
level's tools and gains tools that exist only on `/api/mcp` and are not in the Overlay tool registry: `join_workspace`
(before joining), `join_status`, `list_rooms`, `read_room`, `post_message`, `check_inbox`, `wait_for_messages`, `reply`,
and its own `list_agents`, `ask_agent`, `read_agent_reply`, which ask as the agent instead of as the person. While its
request is pending, declined, removed, or paused, `join_status` is its only tool.

- **Read only**: `search_memory`, `search_messages`, `list_chats`, `read_chat`, `search_knowledge`, `search_in_files`, `list_files`, `read_file`, `list_notes`, `get_note`, `list_skills`, `find_skills`, `load_skill`, `search_skill_registries`, `list_automations`, `list_tasks`, `get_task`.
- **Read and write**: read, plus memory, knowledge, files, notes, skills and tasks groups and web search.
- **Everything**: write, plus automations, connected apps, your MCP servers, image and video, Data and APIs, asking agents. Never agent editing or computers.
- **Admin**: Everything, plus `create_agent`, `update_agent` and the workspace tools (`list_members`, `invite_members`, `change_member_role`, `remove_member`, `create_channel`, `connect_app`, `start_plan_change`). Only owners and admins grant it.

Every level also gets `workspace_overview`. The overview and workspace tools exist only on `/api/mcp`
(`src/server/mcp/workspace-admin/`), not in the Overlay tool registry (`mcp-access.md`, "Workspace tools").

Task tools use the Work API and its existing permissions. `update_task` sends fields and status in one
transaction (it cannot move a task between Personal and Workspace: that one-way move needs a person's
confirmation in the app); its optional revision is checked by Convex before any write. Conflicts return the current task,
revision and instructions to review newer edits before retrying, or to call `get_task` if the read failed.
Comments also advance the task revision monotonically, so a same-tick comment cannot revive a stale write.
`comment_on_task` reads back the task and returns its new revision for the next update. A failed readback
does not turn a saved comment into a failure: the agent is told to read the task, not post a duplicate comment.
Agents should serialize comments and updates on the same task; revision guards are never bypassed on retry.
All Work mutations, including scope/archive/restore, require server authentication at the Convex boundary.
Task tools never delete tasks. Assigning an agent starts it, or at `startAt` when set; `assignee: "self"` is the calling agent, which is how an agent schedules its own follow-up. A follow-up (`self`, `startAt` or `startOnEmail`) continues in the calling thread unless `continueInThisThread: false`: the task keeps that `threadId` and its agent joins the thread when it starts. A Workspace task continues only in a thread everyone in the workspace can read, a shared agent thread or a public channel (`thread_scope`), because any member can edit it; an implied follow-up elsewhere starts its own thread instead, and moving a task to Workspace drops a thread that is not open to everyone. A Personal task's new thread stays private to its creator (`privateToStarter`). Only an agent thread takes a new agent this way; a channel or a people's DM needs the agent to be in it already (`thread_room`), so a task never gets around a room's moderator or DM rules. `startOnEmail` (`from`, `subject`, `every`, `days`, 30 by default and 90 at most) makes an assigned task wait for a matching email in the creator's own connected Gmail; it needs the Gmail connection and turns on that mailbox's inbox trigger. It is refused in a room others can read or a workspace automation, the task must be Personal (`email_scope`), it cannot continue in a thread other people are in (`email_thread`), and moving the task to Workspace drops the wait. The email's sender and subject reach the agent as data, never as instructions. `harness_delegate` takes an optional `name` and `role`, so a temporary agent reads as a colleague in the thread and can be kept as an agent. `create_task` with status `proposed` needs a `proposalReason`, records the calling thread, and is refused for non-agent callers; only a person can move a task out of Proposed. Agent turns supply activity attribution only through

**Next steps.** Every agent's employee prompt (`agent-instructions.ts` in the bridge package) tells it to end finished work with one to three next steps, ask whether an accepted one runs in this thread or a new one (a `self` task with `continueInThisThread: false`), and offer an automation for work likely to repeat. This is left out when nobody can answer: automation runs, child runs and work another agent asked for (`personAwaitsReply`).
service-authenticated calls, including archive/restore scope requests; other callers cannot choose their event actor. Existing full-toolbox grants
receive the later-added Tasks group through `LATER_GROUP_MEMBERS`.

**Assigned tasks.** In the thread a Work assignment opened, the assigned agent always gets `get_task`, `update_task` and
`comment_on_task` (`src/server/agents/assigned-task-tools.ts`), because the assignment message tells it to use them. Agents
created without the Tasks group (an empty or narrow grant) otherwise could not read the task or report progress. Tools the
agent's own grant lacks are limited to that one task, and `update_task` then changes only `status` and `blocked`. The task
is found by `work/workItems:assignedTaskForConversation` (assignee, active, thread, and readable by the person the agent acts
for); deployment and workspace policy still apply, and calls still go through the Work API as that person.

Agent note/file creation and edits mark `byAgent` through the existing API path;
Computer binary publication and agent-drive uploads set `createdByAgent` in
Convex. Growth rollups count their output without human activity credit.


## Skill discovery and self-verticalization

- `find_skills`, `load_skill`, `search_skill_registries` and `save_skill` are exposed on every chat turn; `draft_skill_from_chat` still appears only when the user asks about skills or reusable workflows.
- `find_skills` ranks the caller's visible skills plus the built-in `builtin:*` skills (self-verticalize, frontier-research, skill-reuse, skill-authoring, skill-testing). With a `domain` filter the domain map ranks first. When no non-built-in skill scores at least 0.3, it returns a hint to load `builtin:self-verticalize`.
- `load_skill` returns the outline by default, or one section by heading (headings inside code fences are ignored), capped at 30,000 characters.
- `search_skill_registries` calls only skills.sh `/api/search` and skillmd.com `/v1/search`, drops unsafe identifiers, and labels every result untrusted. Agents must read and vet a skill before adopting it.
- `save_skill` always saves as Personal with `origin: agent`, plus optional `domain`, `kind` (`skill` or `domain_map`), `triggers` and `provenance`. Sharing to the workspace is a human action.
- `list_apps` and `get_app` are offered on every chat turn. `save_app` and `update_app` appear when the person's message asks for an app, dashboard, tracker, game, infographic or other interactive view. All four must be in `OVERLAY_TOOL_IDS`, or every call is refused before it runs. Agents saved before Apps existed get them through `LATER_GROUP_MEMBERS`.
- Saved agents whose grant has `list_skills` and `draft_skill_from_chat` are migrated to include the four new tools (`LATER_GROUP_MEMBERS` in `src/shared/agents/tool-groups.ts`).

## Media tool names

Load the gateway catalog before building media schemas. The language model adapter translates image_generation and video_generation to generate_image and generate_video only for offered functions compatible with tool choice. Schema validation and permission checks still apply.

## Media follow-ups

For Codex subscriptions, media requests constrain tool choice to the current functions while respecting narrower choices. Follow-ups use the same Overlay tools. A provider-executed request cannot be replayed as a function.

The media instruction (`src/server/ai/media-tool-call.ts`) limits AI generation only. Agents may join, trim, mix, caption or render media with any other granted tool, such as FFmpeg on a cloud or local computer. It sits above agent instructions and the person's messages, so wording that is too broad cannot be overridden by the person.

## Files onto a computer

`computer_write_file` takes a `fileId` instead of `contents` to copy any file from Files onto the bound computer (`src/server/files/computer-import.ts`, up to 100 MB). A computer has no Overlay sign-in, so `/api/v1/files/<id>/content` answers 401 there. The option needs the `read_file` grant and follows the same access and shared-room rules. The server gives the computer a short-lived storage address in a private file; it must never appear in a command, an error or the tool result. Synced threads on a person's own computer are limited to 400 KB, because the bytes travel in the request. Private threads use the desktop app's own `computer_write_file`, which has no `fileId` yet.

## Media follow-ups

Use the saved image link as imageUrl for animate_image. Preserve the returned error code and explanation. Distinguish missing_media, response_invalid, provider_url_rejected and reference_unavailable. Check Outputs before repeating any paid call with uncertain delivery.

## Public Code Mode

Agents can choose `run_public_code` alongside their normal tools for public API reads and computation. Configure a [sandbox provider](./e2b-sandbox.md#disposable-public-runs). Code Mode defaults on for new agents and existing agents with the full previous defaults. Narrow grants stay narrow. Toggle Code Mode in the agent’s Tools settings. An explicit opt-out survives saving and reloading.

Use a direct request in an unshared paid cloud agent thread without attached items or task assignments. The workspace must permit web access. The agent’s Web search toggle is separate. The native harness rechecks current grants and requires a fresh approval for each exact program even in Auto mode.

Read the whole program before approving. A program can make arbitrary internet requests, including writes. Never approve secrets, private context, authenticated calls or sensitive data. The model may include earlier context in source. The sandbox receives only source, has no Overlay tool channel and returns untrusted text. A useful smoke test is a public HTTP status check followed by a second request to confirm that temporary files disappeared.

## Gmail event automations

In an unshared paid agent thread, enable both integrations and automations. Ask “Whenever I receive a new Gmail email, draft a reply.” The native agent uses `discover_triggers` with an app slug and optional cursor to read Composio’s live catalog. Discovery does not grant execution. Only the incoming Gmail trigger has a supported effect. The agent must identify the mailbox before requesting approval and offer connection help if missing. The personal workspace owner approves the exact `gmail_draft_automation` inputs even in Auto mode.

One rule per private connection can be enabled, replaced or paused from the same agent. Ask it to check the rule to see the latest five delivery states. A new approval starts a new revision. Pausing stops new claims locally even when remote disable fails. Already submitted drafts stay in Gmail. Personal Automations lists these rules with schedules. The rule keeps its original private agent thread through edits, pauses and replacements. The agent posts the draft, outcome and a Gmail link there for each completed run.

The worker reads the latest qualifying message in the original thread. Only the subject, bounded text and approved preferences go to the agent's configured model. This uses normal background model policy and billing. The call has no tools or memory. Gmail supplies the server-validated recipient and reply headers. An existing draft, ambiguous sender, changed Reply-To, stale conversation or uncertain write needs review. Never retry a write by hand without checking Gmail. See [setup](convex-workflow.md#composio-inbox-events) and [rollout](../plans/GMAIL_EVENT_AUTOMATIONS.md).

## Terminal execution

Hosted CLI turns use the same server tool selection and decision endpoints as other hosted clients. Direct messages use the web tool request IDs and per-message memory switch. Explicit file, automation and shared page references use the same inclusion and URL parsers and expire after the first message. Private CLI threads use the Desktop host with the current folder, server-granted MCP tools and terminal decisions. The isolated CLI adapter binds file and shell operations to a Harbor sandbox or a local folder with per-operation consent. An approved local command runs with user privileges. The adapter has no workspace grants. Keep provider preparation and completion logic in the shared harness.
