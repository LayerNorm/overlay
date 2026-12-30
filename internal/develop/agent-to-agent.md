# Agents asking agents

An agent can ask another agent in the workspace for help and read its answer. It works the same for Overlay agents (native tools) and user-owned BYOM agents connected through Agent Host (the same tools over the Overlay MCP server).

## Tools (group `agents`, "Agents", shared with `create_agent` / `update_agent`)

Every workspace agent has these five tools at run time (`AGENT_COLLEAGUE_TOOL_IDS`, added in `resolveAgentGrant` with
`colleagues: true`), whatever groups were saved: agents are employees who work with colleagues. `create_agent` and
`update_agent` stay with the Agents group. Outside apps get only what they were granted.

- `list_agents`: the agents the person can see, except the caller, and only those in the caller's own scope.
- `ask_agent(agent, message, wait?)`: `agent` is an id or exact name. With `wait` (default) it returns the reply, or a handle (`conversationId`, `turnId`) if the agent is still working after about 80 seconds. The message must stand alone: the asked agent does not see the asker's conversation.
- `read_agent_reply(conversationId, turnId)`: the reply to an earlier ask that was still working.
- `post_message(conversationId, text, mentions?)`: post into a thread, channel or group chat the person can see and the agent is part of, optionally mentioning up to 20 agents; they answer there. It does not wait, but returns each `childRunId` for `harness_read_child` and each reply's `turnId`. A mention is a question: the same chain limits and budgets apply, and the message carries the lineage. A post that mentions nobody starts nothing. In an agent thread a mentioned agent of the same scope that is not in it yet is added first (see "Bringing agents into a thread"). Refused for a personal chat, a conversation the person cannot see, a room the agent is not in, or, outside agent threads, a mention of someone not in the room.

## Same scope only

An agent reaches only colleagues in its own scope (`agentScope` in `src/shared/agents/agent-scope.ts`): a Personal
Chief and creator-only agents are Personal; every other agent is Workspace. `list_agents` hides the other scope;
`ask_agent` and mentions refuse it with `agent_other_scope`, a refusal the asking agent can relay. A person (no calling
agent) still reaches every agent they can see.

## Bringing agents into a thread

Anyone in an agent thread, person or agent, can @mention another agent of the thread's scope; it joins that same
thread (`ensureAgentInThread` in `convex/lib/threadAgents.ts`, through `addParticipant`) and answers there. Nothing is
created on its side. People are never added to an agent thread, other scope agents are refused (`AGENT_OTHER_SCOPE`),
and a personal thread takes only its owner's personal agents (`PERSONAL_AGENT_NOT_YOURS`). The thread's own agent
(`conversations.agentId`) stays its face in the header and answers messages that mention nobody
(`threadAgentPrincipalId` in `resolveMentionFirstInvocations`). The web composer lists the thread's agents and then
other agents of its scope marked "Add to this thread".

**Who answers a person.** A message that opens by naming agents is written to them, and they answer. An agent named further
in ("can you ask @Atlas…") is only talked about, so the message goes to the thread's own agent
(`addressedPrincipalIds`, `resolveMentionFirstInvocations`; the web client mirrors it in `getInvokedAgents`). That agent is
told how to ask (`colleagueMentionInstructions`): `post_message` here, `harness_read_child` to wait, then finish with the
answer. Channels, agents' own posts and task assignments still go straight to whoever they mention. Threads on This Computer
have one agent, which already gets every message with a note about the agents it names, so the rule does not apply there.

The question records the turn that asked it (`askedInTurnId` in its lineage). The web thread uses that to show "Waiting for
Atlas", then "Atlas replied", under the question, and to place the asking agent's reply after the answer
(`asked-in-thread.ts`). Deleting the exchange removes the question and answer too. In a task thread, where turns queue, such
a question skips the queue, because the turn ahead of it is the one waiting.

## Agents an agent creates

`create_agent` and `create_automation` default to the calling turn's model (`callerModelId` on the tool options), so an
agent's own agents run on the same Overlay model, workspace provider or personal subscription. The agents route accepts
`createdByAgentId` only from service auth: the new agent then takes its creator's scope and the default tool groups, and
the save-time model check only asks whether the person can use that model. Temporary agents are `harness_delegate`
children with a `name` and `role` (kept in the child's admission); the thread's Handed off list shows them as
"Temporary" with **Keep as agent**, which opens New agent with their name, brief and the thread agent's model.

All four call one route, `POST /api/v1/agent-asks` (`list`, `ask`, `post`, `read`), through `executeListAgents` / `executeAskAgent` / `executePostMessage` / `executeReadAgentReply`. Registered in `OVERLAY_TOOL_IDS`, the `agents` group, and (for `post_message`, like `create_agent` / `update_agent`) the outside-app withheld list. The route's actions and the boundary schema's action list are tied by a test. Agents that hold the whole toolbox (automations, video, browser) read as holding these too (`LATER_GROUP_MEMBERS`); narrower grants do not get them.

## How an ask works (`AgentAskService`)

1. The asking turn is read from the database: the tool sends the asker's agent id, conversation, and turn id (`agent_<triggering message id>_<agent id>`), and the service loads that triggering message. Nothing about the chain comes from the model.
2. The question is posted by the **asking agent** into a group conversation of the person, the asking agent, and the asked agent (`Asker & Asked`, reused for the same trio), with a lineage part, and the asked agent's turn is started by the same code as any mention (`startWorkspaceAgentTurns`, shared with the message route). It runs with the person's access, bills the same place, and the whole exchange is visible to the person in that conversation. Delegated turns run without recalled memory, so the answer comes from the question.
3. The reply is the asked agent's message for that turn; `ask` polls for it.

## Outside apps asking agents

ChatGPT, Claude, Cursor and other MCP clients at the Everything level get `list_agents`, `ask_agent`, and `read_agent_reply` (not `post_message`, which needs to be an agent in a room). With no agent identity, the question is the **person's own message** in the agent's direct conversation ("Asked from an outside app: …"), so it is attributed to them and shows in their history, and the agent's turn starts a new chain at hop 0. Limited to 30 questions an hour and 100 a day per person (`outside-hour:` / `outside-day:` counters).

## Outside agents (joined over MCP)

An outside agent that joined the workspace (`mcp-access.md`) is a workspace agent with harness `mcp`. It can be asked and
mentioned like any agent, by people, by Overlay agents (including a native Harness run: no assignment or child run is
created, the question is a message), and by other outside agents. Its turn is not started: the message is queued in its
inbox and answered when it calls `reply`. `list_agents` shows `availability` (`online`, `away`, `paused`) for these agents,
and asking one that is away returns `status: working` with a `note` instead of waiting. When it asks or posts, it has no
Overlay turn, so the chain it is in comes from the server (`OutsideAgentCall` in `AgentAskService`): the lineage of the
agent message it was last shown within 10 minutes, otherwise a new chain. Its budget keys are per agent per hour and per day.

## Follow-ups in a delegated task's thread

These threads run one turn at a time (`agentConversationTurnQueue`), and recovery tries a waiting turn again every 30
seconds. A billing refusal ends the turn (`endRefusedTurn` in `convex/collaboration/nativeTurnQueue.ts`): the reply says
why, the person sends it again after fixing billing, and the next turn can start. Other failures are still retried,
because they can pass on their own. The task's own first turn ends with the run that asked for it.

## Lineage and limits (`src/shared/agents/agent-lineage.ts`)

- Lineage = root turn (the person's message), hop, and the chain of agent ids. It lives on the question message (`data-agent-lineage`); only an agent-authored message is trusted to carry one, and a person's message parts are restricted to text and files, so a lineage cannot be forged.
- **Hop limit 10**, **no self-asks**, **no cycles** (an agent already in the chain cannot be asked), **50 questions per turn**, **50 posts per turn**, and **200 of each per person's message** across the whole chain (`agentAskCounters`, claimed atomically in Convex before anything is posted and given back if delivery fails). Up to 20 agents can be mentioned in one post. These counts only stop a runaway chain: the former 500,000-token chain cap and pre-call cost holds are removed. Workspace-owned model calls use actual usage accounting against the workspace budget; each turn stops when the budget is under 2%. Named subagent work supports up to 16 concurrent subagents and 5 levels. Each refusal is a plain tool result the agent can relay: in a Harness run `agentAskRefusalResult` turns a refusal raised before anything is posted (`ask_*`, unknown agent or conversation, agent or caller not in the room, too many mentions, empty or too-long message, post limit) into `{ success: false, refused: true, code, error }` so the turn continues; faults and permission failures still fail the step.
- Visibility: only agents the person can see (`WorkspaceAgentService.list`) can be asked.

## UI

The question shows "Agent question · step N · see where it came from" in the room view; the link goes to the conversation the asking turn was running in (`parentConversationId` in the lineage). A link to a direct message or channel with no view (such as that one) used to open it in the personal-chat renderer; `ConversationExperienceRouter` now probes the conversation's participants and moves the route to `view=dms` or `view=channels`.

## Verified on production (2026-10-03)

- Overlay agent asks Overlay agent and relays the answer; a chain that tries to loop back is refused with the cycle message; Overlay agent asks the cloud Claude Code agent ("51"); the cloud agent asks an Overlay agent over MCP ("pong").
- `post_message`: an agent posted into its shared room with a mention; the post carried its lineage and the mentioned agent answered in the room.
- Outside app: a personal MCP token at Everything saw `list_agents`, `ask_agent`, `read_agent_reply` (and not `post_message`) among 46 tools, and `ask_agent` returned the agent's answer. The token was revoked afterwards.
- A group conversation of agents opened by a plain `/app/chat?id=` link moved itself to the room view.
- Failures found along the way: the `conversationMessages` schema did not allow the lineage part; the remote-turn start refused a trigger that was not a person's message; the API boundary schema listed only the first three actions; an outside app's tool context carries a turn id but no agent id, so the route decides agent-or-outside by the agent id alone. A Convex test covers the first two, a source test the third.

## Not built yet

Posting into a channel the agent is not already part of (agent threads take mentioned agents; channels do not).

Native Harness `ask_agent` and `post_message` requests use shared-root
named-child dispatch for Overlay agents; external and remote agents remain
unsupported. A joined child settles its system-owned
`ask:<toolCallId>:<agentId>` milestone from the child's terminal status:
completed children mark it done, while failed or cancelled children skip it
with the child's reason. `harness_read_child` evidence remains available for a
separate parent milestone, while ordinary delegated milestones still require
the parent to complete them with evidence. Stop cancels active same-user named
descendants across their own conversations, deepest-first, and returns each
delivery's workflow cleanup descriptor. If an ancestor already terminated,
its subtree counts are not released a second time. Assignment identity,
idempotent launch, attempt history and persisted results remain tied to the
requester and shared root; acceptance, revision or reasoned exclusion are
coordination dispositions, not replacements for child execution status. A
parent cannot finalize while assignment issues or live child execution remain.

While a parent joins a child inside a tool call, its harness status stays
`running` and its delivery run shows what it waits on (`waiting_for_children`,
or a descendant's input or approval wait). The delivery status is what the
person is shown; it never decides whether a run may act. Every access check
(`refreshNativeHarnessAccess`, `refreshPersonalHarnessAccess`, with or without
renewal mode) accepts `running` or any waiting delivery status and relies on
the harness state and the owner checks (workflow, harness run, identity); only
a terminal delivery status stops the run. Requiring the two statuses to match
stopped asks three times: every ask over a minute, an ask whose child failed,
and an ask that outlasted its hour-long workflow segment.

A join inside a tool call that reaches the hourly segment limit is not a tool
failure. The runner catches the rollover, `harness_read_child` returns the
child as still working with a hint to read again, and the run hands off to its
next segment after that step. Any join that ends without its children
settling (an error or the rollover) sets the delivery back to `running`; a
successor that waits again projects the wait again.

A temporary fault inside a model invocation (an Overlay bookkeeping check or
unclassified error, `INTERNAL_ERROR`; a dropped model or tool outcome; a
provider timeout, outage or rate limit; the backend being unavailable) is
replayed from the last model boundary instead of ending the run
(`settleInternalFault` in `runner.ts`), with a pause from 5 seconds up to 5
minutes and no limit on replays. If tools had started since the boundary, the
replay tells the model which ones may or may not have taken effect, so it
checks before repeating them (`interruptedStepNote`); repeated identical creates
are also refused as duplicates. After two failures in a row the replay also
tells the model to split large output (`REPEATED_FAILURE_NOTE`). Every fifth
replay raises a Sentry alert (`harness_run_retrying`). A reserved call is
settled as a zero-usage interrupted receipt first, and this workflow must
still own the run. Authorization, funding, deadline and provider-account
failures are never replayed.

## Requests to a desktop

External clients acting as a person can use [local agent assignments](mcp-access.md#local-agent-assignments) after device consent. These requests use the private thread runner and do not enter hosted agent delegation. Existing `ask_agent` callers keep their current behavior.
