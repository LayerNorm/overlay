# Harness simplification

Status: approved by the owner on 2026-11-29, including removing the old automation fee. Phase 0's three fixes and Phase 1 are built on `codex/product-fixes` with tests: not merged, deployed or checked on a preview. Phase 1 takes one tool call's full access checks from 9 to 5 for an agent that owns the reply, 5 to 3 for sub-agents and 4 to 3 in personal chat (`access-check-count.test.ts`). Each model call still makes 2, so one model call plus one tool call makes 7 for that agent and 5 in personal chat. Phase 2's runner, admission code, fee and reply-text code are removed on the branch; its approve, events and stream routes stay until their callers are checked. Two Phase 5 changes are built: recent leases are not saved again (item 6), and plan history is no longer written (part of item 3; its existing rows stay). Item 7 was tested and rejected. See **Before the remaining phases** for what the rest waits for. Self-hosted deployments must finish old automation runs, approvals and handoffs before they update. The access check test doesn't count Convex calls yet, and native start's test-only options stay because its tests use them. Runs already stuck on a summary still need counting, and the two Phase 0 follow-ups (the Convex finish guard and the lost transcript test) are open. It builds on the harness cleanup from PR #743, which merged to `main` on 2026-11-30. Its web release and Convex backend are live; agents haven't been tested in production since. The findings came from reading code; no production data was read. Items marked **(checked)** were read in source a second time. Confirm the rest as each phase starts.

## Goal

Make the harness do less work per step and have fewer ways to handle the same thing, without weakening access, billing or crash safety. Smaller files alone don't count.

The size is real, but it isn't the main problem:

1. **Each step repeats work.** By one count from the code, a model call plus one ordinary tool call in an agent's own run makes at least 50 direct harness calls to Convex and 11 full access checks (2 for the model, 9 for the tool). A personal chat tool call makes about 17 Convex calls, against an agent's 27. Measure these before changing them.
2. **Failures have overlapping paths.** Response recovery, fault replay, summary recovery and deadline handling each decide separately what to do with an open model call.
3. **Replaced systems are still here.** These include the old automation runner, a second way to stream text, resource pauses, billing holds and the old verifier's state.

## Rules for every phase

- **Keep both important access checks:** one right before the provider call and one right before a tool's side effect. Remove a check only when a later one covers everything it did, with no side effect in between.
- **Never record zero usage when usage was observed,** and never charge it twice.
- **Temporary failures never end a run** (`NEVER_STOP_RUNS_PLAN.md`).
- **Keep what makes a run safe to resume:** the operation ledger, receipts, reserve-then-bind dispatch, owner and generation checks, the lease, the handoff outbox, late results and size limits.
- **Runs in progress:** on Vercel, workflows stay on the deployment that started them, but a handoff can start new code with a stored payload. New code must accept old payloads and checkpoints. Don't assume self-hosted deployments pin runs: drain them before moving, renaming or removing steps.
- **Release order:** web first, then Convex. The one exception is in Phase 5. Before removing stored fields or old callers, run a read-only count for each deployment, including self-hosted ones. Keep the results out of this repository.
- **One phase per PR.** Each must work and roll back on its own. Don't mix prompt changes with code removal.

## Before the remaining phases

The counts run before Phase 2 covered hosted production only. Count each self-hosted deployment separately.

- **Release 1 is Phases 0–2 and the two Convex changes above.** Deploy web, then Convex, and verify each one.
- **Phase 3** waits until Release 1 has run in production without new lost-usage or stuck-run alerts. Keep the `awaiting_reconciliation` code until no stored run needs it.
- **Phase 4, items 1 and 2,** need Convex support live before web uses it, so each takes two releases. Item 3 waits until its fallback and every conversation type are checked.
- **Phase 5, items 1–3:** unfinished runs in hosted production no longer need the old verifier, plan or resource-pause data, but older workflows can still call the old functions. Remove web support first, then Convex. Clear plan history rows in small batches before dropping the table.
- **Phase 5, item 4,** waits until someone reviews the ended runs that still have billing holds. Never release them automatically.
- **Phase 5, item 5,** deploys Convex support before web uses it.
- **Phase 2's old routes** wait until mobile, the packaged run viewer and outside API clients no longer use them.
- **Phase 6** waits for agreed pass criteria and a test budget.

## Phase 0: fix what can lose usage or get stuck

Do this before simplifying recovery. Start each fix with a failing test that uses the real ports and Convex reducer, because the runner's mocks hide these bugs.

1. **Model usage can be lost (checked).**
   - **Cause:** the runner saves usage in WorkflowAgent's `onStepEnd` and `onEnd` callbacks, and the SDK discards errors from both. Running its installed `mergeCallbacks` with a failing callback showed no error. Two things can then go wrong if billing didn't complete:
     - If the run continues, `settleInternalFault` can close the open call with a zero-usage receipt.
     - If it was the last call, the run can finish with the call still open, because `finishHarness` doesn't check for one.
   - **Fix:** keep each observed result until its usage is saved. After the stream returns or throws, retry saving it, with backoff and an alert, before the run replays, hands off or finishes. Cover summary calls too. Use a zero receipt only when no usage was observed. If the price is unknown, keep the observation, alert and don't guess.
   - **Later:** make Convex refuse to finish a run with an open call, but only after older workflows drain. Doing it sooner could push them into the zero-usage path.
   - **Also test:** a transcript write that fails after its receipt is saved, including when the next call has already been saved. Check for missing messages.
2. **A cut-off summary can leave a run stuck (checked).**
   - **Cause:** if a summary call is cut off after it is sent, the run waits for it to be settled, then asks the person for help. Nothing settles that call, and a reply can't resume the run because `resumeHarness` refuses while a call is open. Two tests in `model-ports.test.ts` expect the old billing-hold behaviour.
   - **Fix:** settle summary calls like response calls, using any observed usage. Keep the two-attempt limit and the full-history fallback.
   - **Existing runs:** count any already stuck this way and recover them separately. Never release a call with a real billing hold or unknown cost automatically.
3. **Check access before copying folders (checked order).** `nativeHarnessWorkflow` attaches delivery and can copy folders to a computer before its first full access check. Cloud computer access checks workspace membership and looks the computer up for that person, and this review found no unauthorized copy. Run the full check first so revoked agent or room access stops the copy too. Allow valid handoffs, and test revocation between the run starting and the copy.

**Done when:** forced failures before billing, between billing and the receipt, and after the receipt each lead to exactly one charge and one receipt. Failed summaries continue or use the full history, and revoked access stops the copy.

## Phase 1: stop repeating work in each step

Web changes only. Add a test helper that counts Convex calls and full access checks for personal chats, agents, agents asked by other agents, and sub-agents. Record the starting counts in the PR.

| Change | Effect | Notes |
| --- | --- | --- |
| For non-control tools, run `authorizeTool` first, then re-read the run and check its status and allowlist. Keep `renewLease` for control tools. **(checked)** | 1 fewer access check per tool call | `authorizeTool` already does everything `renewLease` does. |
| In `executeNativeHarnessTool`, run the access, input and approval checks once, right before execution. **(checked)** | 1 fewer access check and tool build | The second pass repeats the first. Confirm that building tools has no needed side effects. |
| In `projectNativeHarnessToolProgress`, check access once, after reading the message and right before writing. **(checked flow)** | Up to 2 fewer access checks per tool call | Only after a review of cancellation and message-read access. |
| Stop writing the workflow's own token stream. **(checked, no reader in this repository)** | About 40 lines | Keep returning the automation reply text. |
| Remove the unused second root read, transcript cleanup after a successful write, and unused test-only options. | Fewer reads and branches | Keep cleanup for duplicates and errors. |
| Share the matching model and capability checks, and sub-agent admission. | About 50–65 lines | Keep access types, tool execution and step wrappers separate. |

**Done when:** for a run that owns an agent's reply, one model call plus one tool call makes at most 9 full access checks, or 7 if the progress change is approved. Today it makes 11. Personal chat goes from 6 to 5. Tests for revocation, changed approvals, cancellation and parallel tools all pass.

## Phase 2: remove the old automation runner

Nothing in the code starts `automationRunWorkflow` **(checked)**. Scheduled runs, Run now and test runs post a message instead, then use the agent or personal chat path.

1. Check that no old runs, approvals or handoffs remain, including in self-hosted deployments.
2. Remove the three old workflow files and `automation-turn-runner.ts` (1,398 lines together, **checked**), then the old admission code in `automation-access.ts` (about 108 lines). **Keep `refreshAutomationHarnessSource` and `workspaceChiefMemoryOwnerId`,** which are still used.
3. Retire the approve, events and stream routes (about 316 lines), then the run viewer and graph fields, as a separate step. First check mobile's approve call, the packaged run viewer and outside API clients.
4. Update the API route catalog, tool catalog, billing coverage, architecture docs and complexity baseline.

**The old fee:** only the old runner charges for workflow steps, at $0.0005 of provider cost per run **(checked)**. Newer runs already skip it, and other chats don't pay it. **Recommendation:** remove it. If it should stay, move it to the new path with its idempotency key before removing the runner.

**Done when:** all three ways to start an automation work for both agents and chats, including approvals and saved replies, and no old runs remain.

## Phase 3: one way to recover

Do this after Phase 0 has run in production without new lost-usage or stuck-run alerts.

1. **Use one function for every failed model call.** It should decide the cause, save any observed usage, then retry, pause or stop. It replaces the two overlapping paths in `model-recovery.ts` and `settleInternalFault` (about 25–35 lines), and covers summaries.
2. **Remove the summary polling and `awaiting_reconciliation`** once no stored run needs them (with Phase 0, about 120–150 lines).
3. **Handle task deadlines one way** (about 40 lines). Today one path creates a `budget` blocker that can fail the run, while another pauses it. Treat an expired lease separately. Keep `HARNESS_SAFE_YIELD`, which artifacts also use.

Keep unlimited backoff and alerts, the notes about interrupted tools and repeated failures, exact continuation after a cut-off, the retry without rejected images, and handoffs.

**Done when:** a table-driven test covers each failure before sending, while streaming, before and after billing, after a tool starts, and during a summary or handoff. Every case has one owner and one expected result.

## Phase 4: one way to stream and save replies

1. **Move agents asked by other agents to the unified stream.** Their child policy doesn't include `publicStreamVersion`, and the writer, reader and checkpoint only accept root runs. Allow only a named child whose run ID exactly matches its delivery, in all three places. Never allow an unnamed sub-agent, because it shares its parent's message.
   - Deploy support in Convex before enabling it on new runs. Until older workflows drain, keep both readers and the old writer.
   - Check web, desktop and mobile, including whether mobile shows a child's reply as a thread root. Check partial replies over REST and MCP, and cancellation.
   - Then remove `native-model-stream.ts`, `createAgentMessageStream` and their flags (about 550–600 lines in all). **Keep tool progress,** which root runs also use.
2. **Finish each agent reply with one transaction.** Today `finalizeAgentMessage` updates the message, then `complete` saves the result again **(checked)**. Combine them (about 60–100 lines), keeping notifications, events, search indexing, pull request links and memory.
3. **Remove the old personal progress write** (about 80–100 lines), only if every conversation type and the transcript outage fallback work without it. The saved-step path makes most of these writes do nothing.

**Done when:** replies show live and save once on every surface, survive a reload or lost connection, and never repeat or drop text between the live and saved versions.

## Phase 5: remove retired state and extra Convex work

Split this into several PRs. First check each stored field, and drain old runs where needed. Make fields optional before code stops writing them, and empty unused tables in small batches before dropping them.

1. **Finish Phase 3 of `REMOVE_HARNESS_VERIFIER_PLAN.md`** (about 160–200 lines with the related plan fields). That plan keeps the details; remove `answerOnly` last.
2. **Remove resource pauses** (about 90 lines). Nothing creates them now, but stored rows and clients still understand them.
3. **Remove write-only data:** stop writing `harnessPlanRevisions` (no reader in Convex or web code, **checked**), then unused checkpoint rows and counters, after checking for outside readers.
4. **Remove old billing-hold fields last** (about 60–80 lines), when no billed call is unresolved. **Keep the model reservation and receipt,** which prevent duplicate calls and charges.
5. **Let Convex handle conflicts for simple updates** (about 50–70 lines). Several callers read a revision, then retry the same update if it changed. Deploy Convex support for leaving the revision out **before** web uses it; this is the one release-order exception. Keep owner, generation and operation ID checks, and keep revision checks for handoffs. Test races, replays and Convex's retry limits.
6. **Save fewer lease renewals.** Keep every access check, but skip the write if the 24-hour lease was renewed in the last 5 minutes. Keep the gap well under the 20-minute stalled-run check.
7. **Rejected: use the result `apply` already has** instead of loading the run again. A temporary check in the Convex harness tests compared the two results after each update. They differed after `record_evidence`: the reload returned different evidence, which the model uses. These reads also happen inside one Convex transaction, so skipping them would not save a call.

Extract pieces of `runs.ts` only when a change needs it. Keep registered function paths so older callers still work.

**Done when:** each removed field has a clean count or a finished migration, and the Phase 1 helper shows fewer Convex calls. Crash, replay, access and billing tests pass.

## Phase 6: simplify what the model sees

These changes affect reply quality, so test them separately. Compare them on the same tasks and models. Measure completion, missing or duplicate answers, repeated actions, model calls, prompt-cache use, time to first text and cost. Agree on the pass criteria and test budget first.

1. Remove outdated or repeated instructions, and repeated plan and evidence text. The fixed text is about 3,370 characters; the state added to each step can be larger.
2. Try a reminder in the normal loop instead of a separate progress call. The separate call costs an extra model call and has caused duplicate answers before.
3. Test removing the no-progress hint. Runs must still never stop for lack of progress.
4. Test keeping the tool list stable when no tool should run. Today, removing tools can change the cached prompt, but it also stops work after an early "done". Keep that protection.

Ship only changes that meet the agreed criteria. If one doesn't, keep today's behaviour and record why.

## What we won't do

- **Merge personal, agent and automation access into one function.** Different identity and room rules would become branches, making isolation harder to review. Share only the matching checks.
- **Split `runs.ts` just to make it shorter.** That moves the complexity without removing it.
- **Replace Workflow SDK, Convex or the model loop.** These problems don't need it.
- **Remove the operation ledger, receipts, reservations, owner checks or saved evidence** because they look similar. Each protects something different.
- **Merge files across workflow or server-only boundaries.** `personal-delivery-attach.ts` and `request-usage.ts` are separate so server code stays out of workflow bundles.

## Checks for every phase

- Run the harness, Convex and durable workflow tests, plus tests for that phase's failures.
- On the PR preview, check agent threads, agents asking agents, personal chat, approvals, questions, stop, scheduled automations and access by another user. Run only the parts each phase can affect, plus handoff and recovery when the workflow changes.
- After release, verify web, then Convex, then the harness alerts. Keep merged, deployed and verified separate.
- Update `convex-native-chat.md`, the changelog and this status in the same PR. Update `NEVER_STOP_RUNS_PLAN.md` when recovery changes. After the last phase, delete this plan and move anything unfinished to `todos.md`.

## Expected result

Phases 1–5 could remove roughly 2,500–3,000 non-test lines, about half of them from the old automation runner. Some estimates overlap, so this isn't a target. The fixes in Phase 0 may add code.

Success means fewer Convex calls and access checks per step, one recovery path, one streaming path, and no usage lost when saving fails. Latency and cost savings still need to be measured.

## Decisions

1. **Approve Phase 0 first.** Recommended, because it fixes possible lost usage and stuck runs.
2. **Remove the old automation fee.** Recommended. Needed before Phase 2.
3. **Agree on quality criteria and a test budget.** Needed only before Phase 6.
