# Agent Swarm Plan

Status: phases 1–4 implemented 2026-12-19 on branch `claude/agent-swarm`, with unit and Convex tests passing. Not yet
merged, deployed or tried on a Preview. Phase 5 (measuring on a Preview) is not started. The owner approved the plan and
[mockup](mockups/agent-swarm.html) on 2026-12-19.

**Goal:** give the Chief an ambitious task ("get the iOS app approved on the App Store") and it makes real progress
on its own. It hands work to the right agents, runs them in parallel, keeps long work going over days, and comes to the
person only when it's blocked, needs a decision or wants a review.

Most pieces exist: the Chief prompt (`src/server/agents/chief-orchestration.ts`), `list_agents` / `ask_agent` /
`read_agent_reply`, durable child runs that use the parent's model (`harness_delegate`), tasks that start their agent on
assignment, `startAt` follow-ups, and the Gmail inbox trigger (`GMAIL_EVENT_AUTOMATIONS.md`). This plan changes defaults
and prompts and adds four small features. It doesn't add a new kind of run, schedule or trigger.

## 1. Every agent is an employee

Every agent gets the employee prompt (`agentEmployeeNote` in `src/server/agent/shared-agent-instructions.ts`), plus:

> Your colleagues are other agents in this {workspace | personal space}. Use list_agents to find the one who owns the
> work you need, and ask_agent or @mention them in this thread to work together. Work that takes days doesn't end
> when your turn does: leave a follow-up task for yourself, or one that starts when the event you're waiting for
> happens. Come to the person only when you're blocked, need their decision or want their review.

- The Agents tool group (`list_agents`, `ask_agent`, `read_agent_reply`, `resolve_assignment`, `post_message`) is on by
  default for every agent. `create_agent` and `update_agent` stay Chief-only by default.
- **Same scope only.** Workspace agents find and ask only workspace agents. Personal agents find and ask only the
  person's own personal agents. Enforce this on the server in `list_agents`, `ask_agent` and @mentions, not in the prompt.

## 2. The Chief delegates, almost never does the work itself

New Chief order of work, replacing "use available agents when their capabilities help":

1. Hand each piece to an existing agent that owns it.
2. If none fits, create one: **durable** if the role will come up again, **temporary** for a one-off. The Chief decides.
3. Do the work itself only when it's trivial: a direct answer or a quick lookup.

The Chief's own job is the plan, splitting it into parallel pieces, leaving follow-ups, tracking every assignment and
follow-up until it's resolved, and sending one combined result. `create_agent` drops "after the user explicitly asks"
for the Chief.

## 3. Created agents use their creator's model

An agent, durable or temporary, uses its creator's model by default: an Overlay model, a workspace provider or a
personal subscription, it doesn't matter. `create_agent` and `create_automation` default `modelId` to the calling
agent's model instead of `NEW_AGENT_DEFAULT_MODEL_ID`. Remove the check in `agent-model-selection.ts` that refuses
personal models for agents an agent creates. Child runs already inherit the parent's model.

## 4. Temporary agents are named children

Temporary agents are `harness_delegate` children: the same durable runtime as any agent, the parent's model, and
never saved as agents. Add:

- A **name and one-line role** on `harness_delegate` ("Review checker: reads App Review notes"). The thread and its
  panel show them with a creature and a "Temporary" label, not as an anonymous child.
- **Keep as agent:** promotes a temporary agent to a durable one with the same name, role, instructions, tools and
  model. Available to the person and to the Chief.

## 5. Follow-ups are tasks

No new primitive. A follow-up is a task assigned to an agent that starts later. It isn't a proposal: agents create
follow-ups without asking when the work comes from something the person gave them. Tasks already have `startAt`. This
plan adds:

- **Continue in an existing thread.** An optional `threadId` on a task. When it starts, the agent posts in that thread
  instead of opening a new one, so it has the full context. The default is still a new thread.
- **Start on an event.** A task can start when an event happens instead of at a time: "when an email from App Store
  Connect arrives." It reuses the Gmail inbox trigger, with the task as the thing it wakes. Email comes first, through
  the person's connected account. The event's content goes to the agent as untrusted data.
- **One-time by default.** A follow-up starts once. "Every time" is an option for watches like the email one; it
  creates a new run of the same task each time, until the task is done or archived.
- The thread and Work show every waiting follow-up with what starts it. People can start it now, change it or archive it.

## 6. @mention agents into a thread

Anyone in a thread, person or agent, can @mention an agent in the same scope. That agent joins the thread and replies
there; no separate thread is created on its side. It stays a participant, so later @mentions or follow-ups can wake it.

- Today `mention-policy.ts` only starts agents a person mentions, only agents already in the room, and never in
  personal threads. Extend it to agent authors and to adding a participant on mention.
- Loop limits stay: agent-to-agent mentions carry lineage and use the same chain limits as `ask_agent`.
- The composer's @ menu lists agents in the thread first, then other agents in the same scope.

## Phases

1. **Prompts and defaults:** §1, §2 and §3. **Done:** on a Preview, the Chief splits a three-part task across existing
   agents in parallel, creates a durable specialist on its own model when none fits, and a personal agent can't see
   workspace agents.
2. **Follow-ups and temporary agents:** §4 and the existing-thread part of §5.
   **Done:** "check back in two days" creates a task that starts on time in the same thread; a temporary agent shows its
   name and can be kept.
3. **@mentions:** §6. **Done:** the Chief @mentions the email agent into a thread, it replies there, and no new thread
   appears under it.
4. **Event starts:** the email part of §5, on the existing Gmail inbox trigger.
   **Done:** a test App Store Connect email wakes the product agent in the launch thread once, even when delivered twice.
5. **Measure:** run about five ambitious tasks on a Preview (App Store launch, product-led marketing push, competitor
   teardown, hiring loop, pricing change). Record how often the person had to step in, how much ran in parallel and
   whether follow-ups fired on time. This is the number that says the swarm works.

## Decisions

Settled by the owner on 2026-12-19:

- Created agents always use their creator's model, including personal subscriptions.
- Follow-ups are tasks, not a new primitive, and aren't proposals.
- Temporary agents run on the same durable runtime as every other agent.
- The Chief almost never does the work itself.

Settled while building, as recommended:

1. Every agent can create temporary agents (`harness_delegate` is a harness tool every run has).
2. A task waits for an email for 30 days unless set, 90 at most. Posting a note in the thread when a wait ends is not
   built yet.

## What was built

- **Phase 1.** Colleague lines in the employee prompt; `list_agents`, `ask_agent`, `read_agent_reply`,
  `resolve_assignment` and `post_message` added to every workspace agent at run time; same-scope checks in
  `AgentAskService` (`agent_other_scope`); delegate-first Chief prompt; `create_agent` and `create_automation` default
  to the caller's model; agents an agent creates take its scope and the default tool groups, and the save-time check
  only asks whether the person can use that model.
- **Phase 2.** `threadId` on tasks (agent follow-ups default to the current thread; the assigned agent joins it);
  `name` and `role` on `harness_delegate`, shown as "Temporary" in the thread's Handed off list with **Keep as agent**.
- **Phase 3.** Agent threads take any agent of their scope by @mention, from people (the composer lists them as "Add
  to this thread") and from agents (`post_message`). The thread's own agent stays its face and answers messages that
  mention nobody.
- **Phase 4.** `startOnEmail` on tasks: sender and subject filters, once or every time, on the creator's own Gmail.
  The Gmail inbox trigger now starts matching tasks before running any reply-drafting rule.

Untested: all of it on a Preview with real models and a real Gmail account; the mobile app shows none of the new task
fields yet.
