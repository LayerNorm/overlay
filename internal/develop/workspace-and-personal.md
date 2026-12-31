# Workspace and Personal

How Overlay keeps each person's Personal corner apart from what their workspace shares. Update this doc with any change
to modes, scopes, moves, the Personal Chief, workspace contexts, or who may search what.

## The rules

1. **Two modes, one switch.** Each person works in Workspace mode or Personal mode (Workspace mode needs Teams; rule 9). The switch sits in the primary
   sidebar and changes every section at once; Workspace is the default and the choice is remembered per person and
   workspace.
2. **Personal lives inside each workspace.** It is the person's private corner of that workspace: their creator-only
   agents, files, notes, skills and automations, and their Personal Chief. It reads that workspace's knowledge, never
   another's.
3. **Everything belongs to exactly one mode.** What you create belongs to the mode you are in. Chats belong to the mode
   they were started in; DMs and workspace channels appear only in Workspace mode, and personal channels only in
   their creator's Personal mode.
4. **Overlap is one-way.** Personal can read Workspace. Workspace agents, shared rooms, workspace automations and outside
   surfaces (Slack) never read anyone's Personal.
5. **Overlay is the workspace's chief.** Each person's own chief is "{Name}'s Chief" (renamable, `personal_chief`). It
   exists only in Personal: not listed in Workspace mode, not mentionable in shared rooms or channels, never answers in
   Slack. Its computer is visible only to its person.
6. **Personal is optional.** It and its chief are created the first time someone switches to it.
7. **Moves are one-way and deliberate.** Personal → Workspace only, by the person's own "Move to workspace", after a
   confirmation. Nothing moves back.
8. **The workspace pays.** Personal mode spends the workspace's budget. Owners and admins see each person's spend and can cap it (Workspace → Billing → Spend per person; `internal/develop/workspace-billing.md`).
9. **Workspace mode needs Teams.** Workspace mode, members and the workspace scope are Teams-only (or billing off, as
   on self-hosted deployments). Free and Personal workspaces are Personal only: the mode switch is hidden and every
   section is Personal. The server refuses invitations (sending and accepting), anything new in the workspace scope,
   moves to the workspace, workspace channels, workspace agents and workspace provider connections. Existing workspace
   data and members stay; nothing is deleted or hidden on the server.
10. **Agents work within their own mode.** A Personal agent (a Personal Chief or a creator-only agent) finds, asks and
    @mentions only its person's Personal agents; a Workspace agent only Workspace agents (`agent_other_scope`). An
    agent created by an agent belongs to its creator's mode and runs on its creator's model.
11. **Workspace agents' threads are shared.** Everyone in the workspace can read a thread with a Workspace agent and join
    it by replying; Personal agents' threads stay private (`agent-thread-ui.md`, "Shared agent threads").

Settings stay grouped into Personal and Workspace sections regardless of mode. There is no guest role: everyone in a
workspace is an owner, admin or member.

## Where each rule is enforced

**Scopes and moves.** One scope engine (`src/shared/workspaces/resource-scope.ts`, `convex/lib/resourceScope.ts`,
`convex/lib/scopeMutations.ts`) gives files, notes, outputs, skills, MCP servers, connectors, automations and work items
a `scope`. `checkMoveResource` refuses `to: 'personal'` (`one_way`) everywhere, including `POST /api/v1/scope` and Work's
own update. The UI offers only Move to Workspace, always through `MoveToWorkspaceDialog`. Agent `visibility` follows the
same rule (`WORKSPACE_AGENT_VISIBILITY_ONE_WAY`; `convex/lib/agentVisibility.ts`), and a member may move only if the
workspace allows member moves or they are an owner or admin.

**Teams gate.** `convex/billing/planTier.ts` decides the tier (`workspacePlanTierFor`; billing off is `unlimited`).
`requireTeamsPlan` (`TEAMS_PLAN_REQUIRED`) guards `inviteByServer`, `acceptInvitationByServer`, workspace
`createChannel`, workspace `agents:createByServer` (not the default Overlay agent) and moves to workspace visibility,
workspace chats and workspace provider connections. The scope engine refuses workspace creation
(`RESOURCE_SCOPE_FORBIDDEN:teams_plan_required`) and moves (`teams_plan_required`). The routes answer 402
`teams_plan_required` with a plain message. In the app, `useWorkspaceScopeAvailable` (`src/hooks/use-workspace-scope.ts`,
live `billing/planTier:forWorkspace`) makes `usePanelScopeState` and the sidebar's route state Personal and hides the
switch; the remembered mode is kept for when the workspace moves to Teams. Workspace → People shows Invite people turned
off with "Inviting people needs the Teams plan." and, for owners and admins, Go to Billing.

**Connecting while setting up.** The one exception: `mayConnectForWorkspace` lets the owner who created a workspace connect
its AI and apps while `workspaceMemberships.setupPending` is set, because setup asks for them before it asks for a plan.
`collaboration/directory:finishSetup` clears the marker and closes the exception. Nothing else opens: invitations, channels,
workspace agents, skills and moves still need Teams. What was connected stays usable on Free and Personal; those have no
Workspace mode, so Settings → Providers and Extensions list it in Personal, where it can be disconnected.

**Automations and their agent.** Moving an automation re-checks its agent in a `beforeMove` hook; `withAgent: true` moves
the creator's private agent in the same mutation (`automation_agent_personal` / `_not_yours` / `_chief` otherwise).

**Accounts never move.** Connectors refuse every move (`connector_reconnect_for_workspace`); in Personal a connected
connector offers Connect for workspace. Moving an MCP server strips its credentials in the move's mutation
(`workspaceMoveCredentialPatch`) and turns it off until it is connected for the workspace and switched on again. Workspace
MCP servers shared before that rule keep their creator's credentials.

**Workspace contexts.** A conversation is a workspace context when others can read it (a channel, a room with more than
one person, an outside surface) or it is a workspace automation's thread (`conversationAudienceIsShared`,
`workspaceAutomationForThread` in `convex/lib/roomAudience.ts`; read through `src/server/agents/shared-room.ts`,
fail-closed). Agentless automation runs re-read the automation's scope every step (`resolveAutomationSourceGrant`). A
workspace context gets workspace reach only — see "Rooms others can read, and workspace automations" in
`internal/develop/tool-catalog.md` for the exact tool, model and context rules.

**Memories follow the place.** `memoryOwnerForPlace` (`src/shared/agents/agent-memory.ts`): what an agent learns in a
workspace context is workspace knowledge kept by the agent (`agent-memory:<agentId>`); without an agent, an automation's
learning goes to the workspace chief (`workspaceChiefMemoryOwnerId`). Everything else, and anything a creator-only agent
or a Personal Chief learns, is the person's. A workspace automation's own messages are never extracted as its creator's
memory. Memories move only through `knowledge/memories:moveToWorkspace`.

**Who may search what.** A live file in Workspace is indexed once for the workspace (`workspaceFilesOwnerId`, visibility
`workspace`, `fileChunkOwner` in `src/shared/knowledge/chunk-visibility.ts`) and searched for every active
member (`canSearchWorkspaceFiles`); personal and archived files stay under their uploader, private. Moves, archives and
restores re-file chunks (`restampFileChunks`). A file chunk with no visibility is private (`chunkVisibleToSearch`). A
workspace file that is a byte-identical copy of its uploader's personal file has no chunks of its own (duplicates are
indexed once per person), so only its uploader finds it.

A person's memories are private to them by default (`owner`; `defaultMemoryVisibility`), and memories saved before that
rule were made private by `migrations/personalMemoryVisibility`. Chat message chunks are `workspace` only in a public
channel; personal chats, DMs and private channels stay `owner` (`src/shared/knowledge/message-visibility.ts`) because one
workspace flag cannot say "these participants". A participant still opens the chat itself; widening search to
participants needs participant-aware chunks first.

**Personal channels.** A channel in Personal mode holds its creator and any of their agents: their Personal Chief,
their creator-only agents and workspace agents (`createChannel` with `scope: 'personal'`, always private). No other
person can ever join, and nobody else's personal agent either: creating one and every add go through
`assertPersonalChannelPrincipal` (`convex/lib/personalChannels.ts`). That rule is what keeps it private, because a room
with one person is not shared (`isSharedRoom`), so agents there keep personal reach and what they learn is the person's.
Its name is unique among the person's own personal channels. It lists only under Personal → Chats → Channels
(`roomList:list` with `scope: 'personal'`; the workspace channel API and Workspace mode never list it), its notifications
carry `conversationScope: 'personal'` so badges and Activity open it in Personal, and it never moves to Workspace or
offers a share link. Chat search (`channels:searchWorkspaceChats`) only reads rooms the person is in, their own chats
and public workspace channels.

**Global search shows scope.** Search results carry `scope` (`search/browse:mentions`; DMs and workspace channels count as
Workspace, AI chats use their own scope). A result from the other mode than the one the person is in gets a `ScopeTag`,
and All | Personal | Workspace (`SearchScopeFilter`) sits at the right of the search input. Agents and connectors have no
scope and show under All only. A one-person workspace shows neither, like `ScopeTag` everywhere.

**Providers follow the mode.** Settings → Providers lists and adds personal connections in Personal mode and the
workspace's in Workspace mode; any member can use a workspace connection. Workspace agents may only run on hosted models
and workspace connections, checked when an agent is saved or moved to Workspace and in its model picker; a run that still
meets a personal model ends with `WORKSPACE_PERSONAL_MODEL` (see `internal/develop/unified-subscription-connections.md`).

**Roles at sign-in.** Every sign-in gives the baseline member role (`createSignedInSession`); automation runs enforce its
capabilities.

An address that starts naming the workspace already open (chat rewrites `/app/chat` to one with its ID) must not reload
the page. `isWorkspaceRouteTargetPending` treats it as resolved, because the wait remounts the page and drops its state.
