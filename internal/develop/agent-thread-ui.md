# Agent thread UI

Thread status stays on the left. On hover or keyboard focus, Archive appears to the left of the right-aligned computer, sync and PR controls without replacing them. Local threads use a device-specific archive.

Agent threads use a flush sidebar layout. Each row reserves a 24px icon box
aligned with the agent avatar, including rows without a current activity icon.
Archive and delete remain separate actions; PR buttons do not navigate the thread.

## Terminal continuity

Web and CLI use `humanThreadMessage` for the main direct-message envelope. The server assigns the agent turn from the saved message and agent IDs. Keep that identity stable across clients. A terminal can continue the same hosted thread or create a new one. Opening an older thread must preserve the participant history and compatibility checks.

## Local tool status

Only an active turn can show a running tool. A pending approval replaces the tool spinner with the
decision row. Show a denial, a final tool error or a missing result outside collapsed work so the
person can see why a reply ended. An interrupted action might already have had effects.

## Pull requests

Only sidebar thread rows render `ThreadPullRequests`. Its popover links each title and repository number to GitHub, with the observation time on the lifecycle state tooltip.
Draft, open, merged and closed use distinct Lucide icons and accessible labels.
No PR indicator appears in the conversation header or body; the thread panel's
Changes tab (below) lists the same pull requests beside the thread. A pull request is
recorded from GitHub connector calls and from `gh pr create` run on the agent's computer
(`thread-pull-requests.ts`): the create command and exactly one printed PR link, in the
same call or a later read of its output. Later `gh` state changes are not tracked. Sending a new message
must retain all previous exchanges in the continuous scrollable transcript.
Newly sent agent exchanges start near the viewport top using a shrinking bottom
spacer, not a filtered transcript. Streaming does not pull readers away from
history. Jump to latest releases the turn anchor and resumes bottom following.
A new turn starts 4px below the header, so a day divider above it is hidden. If the
reply row shrinks and the browser pulls the list up, `useAgentTurnScroll` restores
that position until the reader scrolls, clicks or presses a key in the transcript.

While a PR is open or a draft, `convex/agents/threadPullRequestRefresh.ts` also rechecks it (after 1, 3, 10 and 30 minutes, then backing off to 12 hours for about two weeks), because merges by the merge queue, people or shell commands never reach the thread's tool results. One pending check per thread (`pullRequestRefreshJobId`). Convex asks the app server (`POST /api/v1/github/pull-requests`), which reads with a read-only GitHub App installation token, because the app's key stays on Vercel and Convex's shared addresses exhaust GitHub's anonymous limit. A private repository without the app keeps the last state the agent saw.

PR metadata is optional on the conversation and returned through the existing
caller-owned agent thread bundle. Associations come from successful structured
GitHub tool results, not assistant prose, arbitrary URLs or search results.
Creation and mutation results associate a PR; subsequent observations can update
an existing association. Failed tool calls must not fabricate a state transition.

There is no dedicated GitHub webhook/status subscription in this path. These are
**last-observed states**, not a live GitHub status feed. Changes made outside the
thread appear after a supported integration operation observes them. Existing
threads are not backfilled from historical prose. Terminal commands and browser
actions without structured GitHub results do not establish an association.

The schema change is additive and optional; no backfill is required. Rolling back
the UI can leave the metadata in place. Keep the optional Convex schema field if
rolling back the writer after rows have been populated; remove persisted metadata
before a later schema contraction.

## Response actions

Use the shared Copy action beneath sent text, including private messages and media prompts. Keep the generated result actions separate so the user can open a completed image or video in the side panel independently of the prompt.

Agent threads are chats with an agent, with the chat actions below rather than a channel's. Each agent reply shows the
same action row as a personal chat reply (`ExchangeActions`): copy, retry,
delete, reply and branch. Like a chat reply, the row shows only while the
reply is hovered or focused, and is absent while the reply streams. The member's own
messages show only a hover copy button. Agent threads show no reactions, thread
replies, pins, saves, edit or report; channels and multi-person DMs keep the
channel toolbar. `RoomMessageItem` switches on its `chatActions` prop, which
`useAgentThreadTurnActions` provides only when the room has one agent
participant with a directory id.

- **Delete** calls `agents/threads:deleteTurn`, which soft-deletes the
  member's message and every agent reply to it (agent reply turn ids are
  `agent_<messageId>_<agentId>`; a started turn also records the trigger on its
  run). It refuses with `TURN_IN_PROGRESS` while a reply is still being
  written. Deleted rows disappear from the agent-thread transcript instead of
  leaving a "Message deleted" placeholder.
- **Retry** is enabled only on the latest reply while nothing is running. It
  deletes that exchange and sends the same text and attachments again through
  the normal send path, so the agent runs a fresh turn with exactly the history
  it had before. Older replies cannot be retried, because a resend lands at the
  end of the thread, after every later exchange.
- **Branch** calls `agents/threads:branch`, which creates a new thread with the
  same agent titled "<title> branch" and copies the main transcript up to and
  including the chosen message (text and file parts only, like chat branches;
  side-thread replies, deleted rows and replies still being written are left
  out; 500-message limit). The client opens the new thread.

Both mutations accept only the caller's own, non-automation agent thread.

## Response and composer behavior

Keep the room composer mounted and inert during compatibility checks, even on slow connections. Only a confirmed read-only or failed state replaces it with a notice.

The shared composer uses 80px square attachment buttons. Hover or keyboard focus shows filename and type;
upload progress, errors and removal stay available. Local and cloud composers use `useChatPanels` for previews.

Personal handoffs use the standard new chat placeholder in both the saved conversation and sidebar event so first-send title recovery still works.

The first text in an unnamed non-automation agent DM seeds a fallback title in the message transaction, even
without a browser. New outside-app and agent-to-agent rooms also request a model title. The background update
checks the original title before writing so it cannot replace a different manual rename. New assignment threads use the same model naming step. Replays, revisions and reused rooms keep their titles.

The harness checks completed work privately. Only a correction replaces the answer. Keep real tool calls in the trace and omit verification commentary and the unchanged acknowledgement from streaming and saved replies. For older replies with that acknowledgement, request the authorized trace before sequence zero to get the saved answer without loading the tool history. This keeps later progress updates from displacing the answer. Strip the exact legacy acknowledgement before grouping work so a later tool call cannot bury the answer in saved threads.

Agent replies use the chat response renderer and indicator: `AssistantVisualBlocks`
for the body (shared with `ChatExchange`) and `ExchangeLoadingState` driven by
`responseLoadingPresentation`, the same rule chat exchanges use. The 24px mark
appears below the author as soon as the reply is pending, stays below the reply
through text and tool-only periods, and disappears when the reply settles or
fails. It is also hidden while the reply waits on the person for an approval or an
answer, because the agent is not working then. Room chrome (avatar with its working eyes, author row, reactions, threads,
approval and input cards) stays around it. There is no separate dots row.
The Notebook assistant panel renders its note conversation with `ChatExchange`
itself (through `EmbeddedPersonalTranscript`), so it shows the same body and mark.

A tool call that waits for the person's approval is saved as waiting (`input-available`, `approvalStatus: 'requested'`),
so its row reads as the action about to run ("Reading notes.txt") above the Approve card, never as failed. The
workflow agent ends that step with the bare call and no approval part, so `publicHarnessStepPersistence` adds one
(`withPausedApprovalRequests`); the result replaces the row once the person approves. `buildAssistantVisualSequence` keeps such a call running
(`input-available`) even when the reply around it has settled, so the row carries the working mark and no separate
"Thinking" line shows. Approve and input answers wake the waiting run through its wake hook
(`wakeWaitingHarnessRun`); the wait's once-a-minute check is only the fallback.

Work task status and priority live in an anchored settings popover. Their values
remain in the composer draft when the popover closes and reset only after successful
submission. Opening the menu must not change the composer height.

While an agent reply in the main transcript is pending or generating, the room
composer shows Stop and supports queue and steer (see "Queue and steer while a
response runs" in `interface-design.md`). Stop stops each generating
reply, including one that appears after the request. Steering stops every run the
person started in the thread, waits for that stop, then sends at once, so the
message never waits in the queue.
Side-thread replies do not count as running for the main composer.

For This computer, the sidebar combines the desktop running list with cloud activity in the page. The local
composer uses the same queue controls and stops through the desktop bridge (see `private-threads.md`).

Opening a chat, agent room or private thread puts the cursor in its composer, and `/`
outside another text field jumps there (`src/features/chat/components/chat/useComposerFocus.ts`).
Focus is left alone on touch screens, under an open dialog and when another field has it.

A reply that could not start for a billing reason (`budget_exhausted`,
`subscription_required`, `payment_pending`, `billing_suspended`) shows its short reason
with one button that opens Settings › Workspace › Billing (`billingRecoveryAction` in
`src/features/chat/components/collaboration/billing-recovery.ts`). `upgrade=1` opens
Choose a plan when the workspace has no plan; a paid workspace lands on its credits and
top-ups.

## Header and thread panel

An agent thread has no solid header. `AgentThreadHeader` (built on `FloatingBar`) floats a pill with the agent's
avatar and name over the transcript, between the sidebar button and ⋯, and messages blur as they scroll under it.
The thread title joins the pill only when the sidebar is collapsed. The transcript pads its top with
`FLOATING_BAR_INSET`, and `useAgentTurnScroll` subtracts that scroll padding so a sent message lands below the bar.

The pill opens and closes the right panel (`ThreadPanel`, rendered by `AgentRightSidebar`), always on the agent's
settings. They look like iPhone settings: a large avatar and name, then grouped rows (`SettingsList.tsx`), each opening
a page with a back button. The agent comes first (model, instructions, tools, memories, daily check-in, approvals,
cloud computer, access), then **This thread**: Files, Changes, Progress and Assignments. People who can't edit the
agent see its model and access without controls. The panel has no tabs. `thread-panel-pages.ts` holds the page stack;
files, notes and links from the conversation open as pages on top of it. ⌥F opens Files, and does nothing while a
dialog is open. There is no Terminal page: commands the agent ran are tool rows in the transcript.

On iPhone the pill opens the same settings as a full page (`AgentPage`), with Threads among the first rows. Its message
bar, bubbles and files are described in `surfaces.md`.

A private thread (not synced) has the same panel without Files and Assignments, which need a cloud conversation
(`PRIVATE_THREAD_PANELS`). `pagesShowing` hides those pages there, and ⌥F does nothing. See `private-threads.md`.

## Assignments

`collaboration/agentAssignments:forConversation` returns, for each assignment,
the response that made it (`messageId`: the parent harness run's
`deliveryAgentRunId` -> `conversationAgentRuns.assistantMessageId`), its
`createdAt` and a `failureReason`. `AgentAssignmentsProvider` (in
`DirectMessageExperience`) loads it once per conversation. Each agent response
ends with one collapsed row for its own assignments (`ResponseAssignments` ->
`AssignmentTrace`), built from the same `Trace` parts as tool-call and "Worked
for" rows: the assigned agents' avatars (each agent once, overlapping, at most three
then "+N") and "Assigned N tasks · …". Opened, each line shows the agent's
avatar, agent and task and its state, and links to its thread; a failed line is red with its
reason underneath. Assignments with no
traceable response and the "Assigned from" link stay below the transcript.
`AssignmentsPanel` lists every assignment grouped by response with "Show in
conversation"; it is the first view of the room sidebar and the Assignments page
of an agent thread's panel. Chats and channels have one sidebar button
(`RoomHeaderActions`) that opens Assignments, with People and Pinned as tabs
(`RoomViewTabs`) and their counts. The button is hidden when the host supplies
its own right panel, as agent threads do; there People is in the ⋯ menu. Thread replies keep their own panel.

- In the transcript, the plan at the end of a reply is open only while that reply runs or waits for an answer;
  once it ends, `RunPlan` folds to its "Plan · x of y done" header, which opens it, so a thread with several
  replies shows one open plan.
- Progress shows each reply's `agentPlan`, newest first: the latest as a `RunPlan`,
  earlier ones folded with "x of y done". Below them, "Handed off" lists the
  thread's assignments and the subagents its replies started
  (`harness/threadSubagents:forConversation`, from each reply's `harnessChildren`;
  `workspace:` children are assignments and are skipped). It lists no tool calls.
  A subagent started with a `name` reads "{name} · Temporary" and has **Keep as agent**, which opens New agent
  prefilled with its name, role and brief on the thread agent's model.
- People and agents can @mention any agent of the thread's scope; it joins this thread (the @ menu marks it "Add to
  this thread") and answers here. A message that mentions nobody still goes to the thread's own agent.
  Private threads show only their newest plan.
- Changes lists the thread's pull requests from the agent thread bundle, as cards
  with their state that open GitHub, and the files its computer edits changed, with summed line counts. There is no stored
  diff text, so it shows no line-by-line diff.
- The panel reads messages through `RoomTranscriptProvider`, which
  `DirectMessageExperience` provides; `threadActivity` derives all three views.
- `overlay:agent-panel` remembers whether the panel is open, its last page, its dragged width (392px default,
  340px minimum) and whether it is expanded. Files, notes and links are not remembered, and close when the
  thread changes. Below 1024px the panel covers the thread, so it always starts closed there.

## Sidebar agent rows

- Each mode pins its chief of staff as a tile above the other agents: Overlay in
  Workspace, the viewer's own Personal Chief in Personal (a personal chief is
  never listed in Workspace). The tile shows its avatar and name, with a
  new-thread button on hover. Agents are listed by visibility: workspace-visible
  agents in Workspace, the viewer's creator-only agents in Personal. Like other rows, clicking it only shows or hides its threads. The
  activity view keeps it as an ordinary row.
- Clicking an agent row only expands or collapses its threads; it never
  navigates or selects a thread. Opening happens from a thread row.
- Opening a thread (or creating one) records the agent as most recently used
  and re-sorts the list in the same click, so the agent and its threads move up
  directly below the pinned chief of staff. `useFlipReorder` animates the move
  (260 ms, disabled with reduced motion).
- An agent's status is a badge on the corner of its avatar, never text under the name: an orange count when it needs
  you, a green dot when a reply is ready, a small ring while it works. It wears one badge, for what matters most, and
  hovering or focusing the agent names the threads behind it. Agents with nothing in progress wear none.

Mac approval prompts name the action and app when available. Expand the prompt to inspect its parameters before deciding.

For personal chats and one-on-one agent replies, ask for one short prompt on the final line of the existing model response. Split the reserved follow-up block before streaming visible text and keep validated prompts in a separate message part. For agent threads, only a signed-in user message opts into fallback generation. If an eligible private cloud reply on an Overlay-funded model completes without a prompt, try one Qwen 3.8 Flash request with a bounded excerpt of the final visible answer. The background model policy checks workspace access, retention requirements and available budget. The request uses existing credits without triggering a top-up or counting as a chat request. If generation fails or no useful prompt is returned, deliver the answer normally.

## Media completion

Treat failed and error events, missing results and interrupted streams as terminal. A started event alone cannot confirm delivery. Saved media can use authenticated file content URLs.

The agent workspace delegates new agent and new thread commands to `use-agent-creation.ts`. While creation is open, automatic navigation to the last agent pauses.

## Code Mode review

Render the entire program in a keyboard-scrollable preview. Preserve indentation and show invisible control characters as escapes. In batches open the program previews by default and leave unrelated tool inputs collapsed. Expanding or collapsing a preview never decides a request.

## Incoming Gmail activity

Each delivery has a distinct assistant turn in the original private agent DM. The visible receipt includes the outcome, a brief explanation, the proposed text when available and a link to the Gmail conversation. Quote external mail fields and reply text literally. Do not expose private reasoning or post into a shared thread.

New agent keeps the creation request in the route until the dialog closes. Setup instructions configure the agent. Only an explicit send should submit a user prompt.

## Shared agent threads

A thread with a Workspace agent belongs to the workspace, like an impromptu channel. `isSharedAgentThread`
(`convex/lib/threadAgents.ts`) is the one test: a `dm` with an `agentId` whose agent is Workspace-scoped, not deleted,
not moved to a computer, not an automation thread and not `privateToStarter`. Personal agents' threads stay private.

- **Reading.** Any active member reads a shared thread (`requireConversationRead`, the `readable` half of `canAccess`).
  Room queries, search, reactions, pins and run steps use the read check; every mutation keeps the participant check.
  A reader has no participant row, so no unread state, notifications or presence (`onlyReadsSharedThread` turns
  `updateMyState` and `heartbeat` into no-ops).
- **Agent turns.** A shared thread is a shared room even with one person in it (`conversationAudienceIsShared`,
  `resolveSharedRoom`): no personal memories, files, skills or connected accounts, no shared browser tab, and what the
  agent learns there is workspace knowledge.
- **Mentions.** Naming an agent brings it in before the send, and the web client counts it as a participant when it
  picks who answers, so the thread's own agent stays quiet. Mention chips cover every workspace agent the person can
  see, under its live directory name, so a chip survives the agent joining mid-send.
- **Search.** Members' chat search also reads the latest 20 threads of each Workspace agent they have not joined.
- **Joining.** Sending joins (`joinSharedAgentThread`, from `insertCollaborationMessage`, `addParticipantFor` and the
  message route's `joinSharedThread`), as a `member`, and records a `participant.joined` event. Leaving is
  `removeParticipant` for yourself; you can still read and reply to rejoin.
- **Listing.** `agents/threads:bundle` lists every member's threads for a Workspace agent, with `startedBy` (name and
  photo) and `joined` on threads someone else started. The sidebar shows the starter's 16px photo and offers Archive
  only on threads you are in. The main-thread marker and the agent's landing thread are always your own or joined.
- **Replies.** A message that names nobody goes to the thread's agent, however many people are in it; naming only a
  person addresses them, and no agent answers (`resolveMentionFirstInvocations`).
- **Header and details.** Room state's `audience` drives the header line ("Everyone in <workspace>" with `UsersRound`,
  or "Only you" with `Lock`), the "<name> started this thread. Reply to join it." note, and Leave thread in the menu.
  People's messages show their name and photo (`RoomMessageItem` already does this for received rows).
- **Delete.** Only the person who started the thread or a workspace owner or admin deletes it; rename stays with the
  starter.
- **Tasks.** A Workspace task continues only in a thread everyone can read (`openToWorkspace`: a shared agent thread or
  a public Workspace channel); a Personal task's new thread is `privateToStarter`, so it stays private even with a
  Workspace agent. An email task treats any open thread as one others can read (`threadHasOtherPeople`).

## Questions and answers

An answered question shows as bubbles where it was asked: the agent's question on the left, the person's answer on the
right (`AnsweredQuestions`, one component each on web and iPhone). While it waits, the question card shows instead.

- The question is saved in the step that asked it, as a waiting `harness_report_blocker` call. `recordHarnessRunAnswer`
  adds the answer to that step when the run resumes. If that save fails, the run continues and the bubble is missing.
- `readAnsweredQuestions` (`@overlay/chat-core`) pairs several questions with the text `formatRunAnswers` writes. If the
  text has another shape, it shows the whole answer once instead of guessing.
- These calls never appear as tool rows and never fold into "Worked for". Later turns read them as what was asked and
  answered. Questions answered before this was added have no saved answer to show.
