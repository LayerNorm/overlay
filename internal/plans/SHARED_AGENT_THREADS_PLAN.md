# Shared Agent Threads Plan

Status: approved 2026-12-19 (share every existing Workspace-agent thread). All five phases are built on branch
`claude/shared-agent-threads`; not merged, deployed or tested on a Preview yet. Changes from the plan: no inline
"joined this thread" line in the transcript (each message shows its author, and the join is a `participant.joined`
event); rename stays with the starter; a Workspace task continues in any thread the whole workspace can read (shared
agent threads and public channels), and a Personal task's new thread stays private (`privateToStarter`).
[Mockup](mockups/shared-agent-threads.html).

**Goal:** a thread with a Workspace agent belongs to the workspace, like an impromptu channel. Everyone in the
workspace can find it, read it, see who wrote each message, and reply. Replying joins them to the thread. Personal
agents' threads stay private to the person who started them.

Because a Workspace thread is readable by everyone who can edit a Workspace task, a Workspace task can again continue
in a Workspace thread. That undoes the rule shipped in `3f7df556e` ("only Personal tasks continue in a thread"), which
existed only because these threads were private.

## Rules

1. **Which threads are shared.** A thread is shared when its agent is a Workspace agent (`agentScope(agent) ===
   'workspace'`: Overlay, the workspace chief and workspace-visible agents). Threads with a Personal Chief or an
   only-me agent stay private, as do personal chats and threads moved to a computer (`movedToComputer`, private local
   threads).
2. **Who can read.** Any active member of the workspace, the same audience as a public channel. Guests and people
   outside the workspace cannot.
3. **Reading does not join.** Opening someone else's thread shows it read-only, with no unread state or notifications.
   Like a public channel, you are not in it until you take part.
4. **Replying joins.** The first message you send (or an @mention of you by someone in the thread) adds you as a
   participant, and the thread shows "Priya joined this thread". From then on you get its unread state and
   notifications, and can leave it.
5. **Who wrote what.** Every human message shows its author's name and photo, because more than one person can write in
   the thread. The agent replies to whoever sent the message it is answering.
6. **Who pays and what runs.** A turn runs as the person who sent the message, exactly as when a member @mentions an
   agent in a public channel today: their access, their workspace budget, their approvals. A turn waiting for approval
   asks the person whose message started it.
7. **What each person controls.** Archive is per person (it already is: it lives on the participant row). Leaving a
   thread removes you as a participant; you can still read it. Only the person who started the thread or a workspace
   admin can rename or delete it. Delete, Retry and Branch on a turn act only on your own messages.
8. **Tasks.** A Workspace task can continue in a Workspace thread, and a Personal task in a Personal thread
   (`thread_scope` means "the task's scope and the thread's scope differ"). Email waits stay Personal-only and keep
   their own rule (`email_thread`), since they post someone's private mail.
9. **Existing threads.** Every existing Workspace-agent thread becomes visible to the workspace when this ships, with no
   migration (the owner chose this on 2026-12-19).

## Design

See the mockup. In Workspace mode:

- **Sidebar.** An agent's thread list now includes threads others started, ordered by activity like today. A thread
  someone else started shows their photo (16px) on the right of the row; your own show nothing extra. Threads you have
  not joined never show unread dots.
- **Header.** A small "Everyone in Northwind" chip beside the title (Lucide `Users`) says the thread is shared. The
  avatar stack shows the people in it, then the agents.
- **Reading someone else's thread.** A quiet note above the composer: "Priya started this thread. Reply to join it."
  The composer works as usual; sending joins you.
- **Thread details.** "People here" lists the humans (who started it, who joined), then "Agents here". Leave thread
  sits at the bottom for participants.
- **Personal mode.** Unchanged, except the header chip reads "Only you" (Lucide `Lock`) and thread details say
  "Only you. Threads with your personal agents stay private."
- **Work.** A Workspace task's Thread row shows the shared thread it continues in again.

## Phases

### Phase 1: Server access and listing

- `convex/collaboration/directMessages.ts` `canAccess`: allow **read** of a `dm` conversation with an `agentId` whose
  agent is Workspace-scoped, not deleted, not `movedToComputer`, for any active workspace member. Writes still need an
  active participant row, so every mutation keeps its current check.
- Add `sharedAgentThread(ctx, conversation)` in `convex/lib/threadAgents.ts` as the single test for rule 1, used by
  access, listing, search and tasks.
- `convex/agents/agentThreads.ts` `listThreadDocs`/`listAgentThreads`: for a Workspace agent list every live thread in
  the workspace, not only the caller's, with `startedBy` (principal id, name, photo) and `joined` (whether the caller
  is an active participant). Personal agents keep the caller-only filter.
- Room `state` and message window queries answer for a reader who is not a participant (`currentPrincipalId` set,
  no read receipt writes, no typing state).
- Search (`channels.ts` readable rule) includes shared agent threads.

### Phase 2: Joining, sending and notifications

- The agent-thread send path (`humanThreadMessage`) adds the sender as an active participant (`role: 'member'`) when
  they are not one, inserts a "joined" system event, then sends. Reopening after leaving reactivates the row.
- The mention policy keeps the thread's agent as the default responder; replies go to the sender.
- Notifications and unread counts already follow participant rows, so readers who have not joined get nothing.
- Leave thread: a participant mutation (not for the agent, not for the last human).
- Rename and delete: starter or workspace admin. Turn delete, retry, branch: own messages only.

### Phase 3: Web UI

- `AppSidebarAgentThreads.tsx`: starter photo on others' rows; no unread state when not joined.
- Agent thread header chip, read-only note, author name and photo on every human message in multi-person threads
  (`RoomMessageItem` already does this for channels).
- Thread details: People here, Agents here, Leave thread; the Personal privacy line.

### Phase 4: Tasks

- Remove the Personal-only continuation rule from `createWorkFor`, `prepareAssignment`, `tidyLinksAfterMove` and the
  `create_task` tool; replace it with "task scope equals thread scope" (`thread_scope`).
- Tests: a Workspace task continues in a Workspace thread; a member who edits it can already read that thread; a
  Personal task cannot continue in a Workspace thread and the reverse.

### Phase 5: iPhone

- The agent thread list shows others' threads with the starter's photo; a reader can reply to join; human messages
  show their author; thread details show people and Leave.

### Docs

`agent-thread-ui.md` ("Agent threads are chats with one agent, not channels" changes), `workspace-and-personal.md`,
`private-threads.md`, `tool-catalog.md` (task thread rules), `surfaces.md` parity, `CHANGELOG.md`.

## Tests

Convex: reader access to a shared thread and refusal for Personal, moved and deleted threads and for non-members;
listing includes others' Workspace threads only; first send joins and posts the joined line; leaving keeps read
access; rename and delete limits; task scope rules. Web: sidebar rows and the read-only note. iPhone: list and join.
QA on the PR Preview with two members.
