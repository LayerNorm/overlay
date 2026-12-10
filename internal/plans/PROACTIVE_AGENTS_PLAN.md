# Proactive Agents Plan

Status: built 2026-12-10 on branch `claude/proactive-agents` (both phases), in review; not merged or deployed. Preview QA on PR 777 passed (proposals, approve/dismiss, scheduled and Start now follow-ups, check-in setting and a real check-in run); a scheduled check-in firing at its daily time is untested. [Mockup](mockups/proactive-agents.html).

Agents only act when asked. This plan lets them act on their own with what already exists: instructions, tasks and automations. External triggers stay out of scope (`EVENT_TRIGGERS_PLAN.md`).

## 1. Employee prompt

`agentEmployeeNote` (`src/server/agent/shared-agent-instructions.ts`) opens every workspace agent's prompt (`buildAgentSystemPrompt`), the default Overlay agent included. The sentences about tasks and automations appear only when the agent has those tools:

> You are {name}, an AI employee at {workspace}. The instructions below are your job. Own their outcomes the way a good employee would: keep your tasks up to date, follow up without being asked, and tell people when you're blocked. To follow up later, create a task assigned to yourself that starts at a set time. For recurring work, create an automation. When you want to do something nobody asked for, propose it as a task. Don't act on it until someone approves it.

The prompt grants no access and skips no approvals.

## 2. Follow-ups are tasks assigned to yourself

- Tasks get an optional `startAt` timestamp beside `startDate`.
- Assigning an agent a task with a future `startAt` schedules the run (`ctx.scheduler.runAt`) instead of starting it right away. The run reuses the assignment's execution and thread. Moving `startAt` reschedules it; archiving cancels it.
- Task tools accept `startAt` (ISO date-time with a time zone) and `assignee: "self"`. Recurring follow-ups use the existing automation tools.
- Convex `prepareAssignment` refuses to claim before `startAt`, so an early or stale callback cannot start it. "Start now" in the task panel clears `startAt`.

## 3. Proposed tasks

- A new `proposed` status, which only agents can set. A "Proposed" group sits at the top of Work and counts toward Needs you.
- A proposal has a short "why", the agent that proposed it, the parent task and the check-in that made it.
- **Approve** moves it to Todo, assigned to that agent, and starts the run. **Dismiss** archives it with an optional reason saved as a comment. People can edit it first. Existing memory learns from both answers.

## 4. Daily check-in

- Each agent gets a built-in **Daily check-in** automation, on at 9:00 AM in the owner's time zone. The agent's details panel can turn it off or change the time.
- Prompt: review your instructions, open tasks, threads since the last check-in and memory. Then update tasks, schedule follow-ups or propose up to 3 tasks. With nothing to do, reply with one short line (the harness has no silent turn).
- One check-in thread per agent (`automations.checkInAgentId`), owned by the first person who can edit the agent and opened it. It does not count toward that person's 25 automations, and only turns on by default in paid workspaces.
- No check-ins when the workspace budget is under 2%.

## Phases

1. **Prompt and scheduled tasks.** **Done:** asked to "check back Friday," an agent creates a self-assigned task that runs once, in the same thread, on time. Rescheduling and archiving behave correctly.
2. **Proposals and check-in.** **Done:** on Preview, a check-in on a seeded workspace makes at most 3 sensible proposals. Approve starts one, Dismiss archives one, a quiet day stays silent. Both themes and narrow widths checked.

## Decisions

1. Check-in on by default for every agent? Recommended.
2. At most 3 proposals per check-in? Recommended.
3. Let people reassign a proposal when approving it? Recommended.
