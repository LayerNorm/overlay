# Better coding tools for Overlay agents

Status: phases 1–3 approved and built on `codex/coding-tools`. Tests pass on macOS and Linux.
Edits, stale edits, images and typed input, approved and denied, worked on a preview's cloud Computer. Not merged,
deployed, released in an Agent Host, or accepted. Signed Desktop checks and the real-task comparison are still to do.
Phase 4 was measured and isn't recommended. Based on Codex's source at `ae78265f0`, which was read but not run.

## Goal

Let Overlay agents make small, safe file edits, look at image files, and answer prompts from running commands. These
must work the same on cloud Computers, a person's own computer, and in private threads.

| Phase | What ships | Agent Host release? |
| --- | --- | --- |
| 1 | `computer_edit_file`, and reading part of a file | Yes |
| 2 | `computer_view_image` | Private threads only |
| 3 | Terminal input and waiting for output | Yes |
| 4 | Parallel read-only searches: measured, not recommended | No |

Build phases 1–3 in order. Each can ship on its own, but host changes can share a release. Codex's `exec_command`,
`write_stdin`, `apply_patch` and `view_image` show that a small set is enough. Its models search with `rg` in the
shell, so we won't add grep or glob tools.

## What's there today

- **Edits replace the whole file.** `computer_write_file` can overwrite newer changes. `tool-run-modes.ts` has rules
  for `computer_edit_file`, `computer_apply_patch`, `computer_grep` and `computer_glob`, but none of them exist.
- **Reads can be cut off without warning.** Agents see at most 256 KB. For a person's own computer,
  `LocalHostSandboxInstance.readFile` gets at most 512 KB and drops the host's `truncated` flag. Saving an edit made
  from a partial read would **delete the rest of the file**.
- **Harness locks can't protect a file on their own.** They don't cover the person's editor, other runs or background
  commands. Private threads don't use the harness scheduler at all.
- **Replays can repeat an action.** Tool steps have `maxRetries = 0`, but after an interruption the model may issue
  the call again. It only gets a note to check first (`interruptedStepNote`). Inserting text could happen twice.
- **Terminals can't take input.** Cloud sessions use `stdin=DEVNULL`; local sessions use `stdio: 'ignore'`. Each call
  can use a new driver process, so input can't depend on a pipe held in memory.

## Phase 1: edit files safely

### Tool

`computer_edit_file({ path, expectedRevision, edits: [{ oldText, newText, replaceAll? }], target? })`

- Edits one existing text file, at an absolute path. Private threads omit `target`. Use `computer_write_file` to
  create files and the shell to move or delete them.
- `oldText` can't be empty, must match exactly, and must appear once unless `replaceAll` is true. No fuzzy matching.
- Check all edits against the original text. Reject overlaps and edits that change nothing. Save all or none.
- **`expectedRevision` is required.** It is the SHA-256 of the whole file's bytes, returned by `computer_read_file`.
  Each edit returns the new revision, so the next edit doesn't need another read. This follows the rule for notes and
  stops a replayed edit from applying twice.
- Return `success`, `path`, `bytes`, `revision`, `created: false`, `linesAdded`, `linesRemoved` and, for cloud
  threads, `computerId`.
- Use clear error codes: `stale_revision`, `text_not_found`, `text_not_unique`, `overlapping_edits`, `no_change`,
  `file_too_large`, `not_text`, `not_found` and `edit_unsupported`. Say what to do next, and never include file
  contents in logs.

Start with exact replacement: it's easy to validate and needs no provider-specific grammar. Codex's patch format is
described as well suited to GPT-5, while Overlay supports many models. Reconsider patches only if the checks below
show a real benefit. Multi-file edits wait too, since saving several files can't be all-or-nothing.

### Reading

- Add optional `startLine` and `lineCount` to `computer_read_file`. Return `revision`, the line range, `totalLines`
  and the full byte count. Calculate the revision before selecting lines, so reading a small part still covers the
  whole file.
- Return a revision only for a complete read of valid UTF-8, up to 256 KB. Larger reads stay available but have no
  revision and can't be edited with this tool.
- Pass `truncated` through `LocalHostSandboxInstance` in a result that can't be mistaken for a complete file. Use
  that result for edits and images, and check other callers of `readFile`.
- Keep the file's BOM, line endings and final newline. Decode UTF-8 in strict mode; never save replacement
  characters.

### Saving

Put the matching and validation code in `packages/overlay-agent-bridge-protocol`, beside `computer-tools.ts`. The
server and private threads both use it. It takes text and returns text, with no file access.

Each computer then provides one "replace this file if it hasn't changed" operation:

1. Read the full file, check `expectedRevision`, and prepare the new text.
2. Write the new bytes to a private temporary file.
3. Take a per-file lock, then hash the current file again.
4. If it changed, return `stale_revision` and leave it alone. Otherwise, keep its permissions and rename the
   temporary file over it.
5. Always remove leftover temporary files.

| Computer | Implementation |
| --- | --- |
| Cloud | Stage the bytes with `writeFiles`, then call a new `file_replace` driver command. The driver copies them next to the target before the rename, because `/tmp` may be another disk. Use `flock`, and bump `DRIVER_VERSION`. |
| Own computer and private threads | Add a `replace_file` request to the bridge protocol. The Agent Host handles it with the same path checks and an in-process lock on the resolved path. |

- Check the approved folder again when saving. Both versions refuse symlinks and anything that isn't a regular file.
  Test that cloud file calls and the driver use the same user, paths and permissions.
- Keep the edited file and the request under the bridge's size limits. Check the encoded request, not only the file.
- Make `computer_write_file` use the same lock. This doesn't make whole-file writes revision-safe, so its description
  should point to `computer_edit_file` for existing files.
- **Remaining limit:** the lock covers only Overlay's file tools. Another program could still save in the brief gap
  between the last check and the rename. Don't call this a guarantee against every writer.
- If the connection drops after saving, the result may be lost. Trying again must return `stale_revision`. The agent
  then reads the file to see whether its edit was saved.

### Permissions and other surfaces

- Follow `computer_write_file`: no extra approval in Ask, but the same grant, room, target and folder rules.
- Add the tool to `COMPUTER_TOOL_IDS` and the Computer entry in `LATER_GROUP_MEMBERS`. That covers saved agents with
  the five original tools. Test full, narrow and empty grants; narrow grants must not expand.
- Keep it out of `/api/mcp` for outside apps, and out of shared rooms that use a person's computer.
- Update tool rows and labels, including `describeComputerWrite`. Update mobile's copy of the Computer group, which is
  already out of date.
- Keep the file lock rule for `computer_edit_file`. Delete the rules for the three tools we aren't adding.
- Tell agents to read, edit, check the diff and run focused checks. They should search with `rg` when it's installed.

## Phase 2: view image files

`computer_view_image({ path, target? })` returns an image the model can see. Private threads omit `target`.

- Accept PNG, JPEG, WebP and GIF. Check the file's contents, not its extension. Reject SVG and damaged files.
- Start with a 512 KB limit everywhere, which the current local read supports. Never send a partial image. If it's
  too large, tell the agent to make a smaller copy. Set a pixel limit as well, since a small file can decode into a
  huge image.
- Send the image through `toModelOutput`, as `computer_screenshot` does. Don't put base64 in text, logs or rows. Keep
  the normal limits and access checks for saved tool results.
- In synced threads, reuse `image-rejection-retry.ts`. It runs only in the server harness, so private threads need
  the same recovery. If a model can't take images, say so plainly and don't claim it saw one.
- In private threads, show the image during that turn, then remove its bytes from the saved transcript. Today's
  cleanup only handles `tool-computer_screenshot`, so extend it and its message.
- Use the same read permissions as `computer_read_file`, with a shared lock on the file. Repeat Phase 1's grant,
  outside-app, label, row and mobile work.
- For synced threads, existing hosts can use `read_file`, so this needs only the server. Private threads run their
  tools in the Agent Host and need a host release.

## Phase 3: type into running commands

Extend `computer_terminal`; don't add a second terminal tool.

- `start` accepts `interactive: true`. It's off by default: commands such as `rg` can read from stdin when it's
  connected, so always connecting it could make them hang.
- `write({ id, text, submit, inputOffset })` sends up to 512 UTF-8 bytes. `submit` is required and says whether to press
  Enter. It was added after cloud Computer tests, where a model dropped the final newline and the command kept waiting. It returns `acceptedBytes`
  and `nextInputOffset`. Sessions start at offset 0, and `read` also returns the current offset.
- `read` accepts `waitMs`, up to 10 seconds. It returns early on new output or exit, so agents can poll less often.

### How it works

- Use a private named pipe (FIFO) in each session's folder, so later driver calls can write to it. The session keeps
  it open for reading and writing. Without `interactive`, stdin stays closed as it is today.
- Lock each session while writing. Check that it's running, interactive and at the expected offset. **Save the new
  offset before sending the input.** If the process crashes in between, input may be lost, but won't be sent twice.
- Write without blocking. If the pipe is full, return `input_busy`. A write of up to 512 bytes should be accepted in
  full or not at all; test this on macOS and Linux. Restore the offset only when it's certain nothing was sent. Any
  other failure returns `input_uncertain`.
- After an unknown result, the agent must read the output and must not resend the input. An old offset returns
  `stale_input_offset`.
- Don't write typed input to session files or server logs. The call is still part of the thread's transcript, and the
  command may print it back.
- **This is a pipe, not a full terminal.** It supports line-based prompts and REPLs. It doesn't support full-screen
  apps, password prompts that need a TTY, or sending end-of-file. Agents use `cancel` to stop a session. Add full
  terminal (PTY) support only if real tasks need it, because it needs a supervisor and, in the Agent Host, probably a
  native package.

### Approvals

- In Ask, approve **every** `write`, not just `start`. Typing into a shell or REPL can run anything. The approval
  must show the session and the exact text, and apply only to that call. With no approval UI, return
  `approval_required`. Auto keeps its current behavior.
- Put this rule in the shared `computerToolRequiresApproval`. Test the server and private threads separately.
- Never ask people for passwords, tokens or other secrets through this tool. Tell agents not to send them.
- `write` locks the whole computer. `read` keeps its shared lock, so a waiting read can hold up later commands for up
  to 10 seconds. If that slows real runs, give terminal reads their own locks; don't drop the rules between commands
  and file edits.

Sessions started before the update return `terminal_not_interactive`. Test stopping, cancelling, sign-out, the
eight-session limit and idle machines. Long commands should still start in `computer_terminal`; `computer_exec` won't
turn into a terminal session.

## Phase 4: parallel searches (recommend not building)

Measured on a preview's cloud Computer on 2026-11-30: five searches sent together, three times, then nine small coding
tasks in Auto across three models (Claude Haiku 5.5, GPT-6 Luna, Gemini 3.8 Flash). The tasks used one small
repository, so this is a small sample. The time saved is an estimate, since no parallel version was built.

- **Searches are fast and calls are slow.** A search took 1–3 ms, but each call started about 4 seconds after the one
  before it. On this repository, five searches run together on a laptop took only 75 ms less than one at a time.
- **Agents rarely ran shell commands back to back.** In 827 seconds of work and 55 tool calls, at most 5 shell calls
  came right after another. Two of those pairs included a command that edited files, so they couldn't overlap. The
  other three included chained commands, which a direct search runner wouldn't accept.
- **It would save little.** Running all five pairs together would save about 20 seconds (2.4%). Without the two that
  edited files, it would be about 12 seconds (1.5%). A direct search runner would save almost nothing.
- **It would also weaken a safeguard.** `authorized-tools.ts` doesn't check Ask or Auto when it decides what must run
  alone, so commands that can need approval run alone in Auto too. Overlapping searches would change that as well as
  the computer lock.

Agents already chain commands in one call. Look into the 4-second delay first (`todos.md`). Reconsider this only if
agents start running many separate searches together.

**Never decide what's safe from the model's word or from `describeCommand`.** That function only writes labels. Even
commands that look read-only can make changes, such as `find -delete`, `sed` with a write command, or `rg --pre`.

## Rollout

1. **Deploy web first.** `localToolsCapabilitySchema` is strict: an older server that sees a new feature name rejects
   all of that host's local tools. The new server must accept the names before any host sends them.
2. **Then release the Agent Host.** Add separate `file_replace` and `terminal_input` features to the bridge protocol.
   Publish the protocol and host, then update Desktop's pinned host and its lockfile, following
   `internal/develop/surfaces.md`.
3. **Handle older hosts clearly.** If a feature is missing, return `edit_unsupported` or `terminal_input_unsupported`
   and ask the person to update Overlay Desktop. Never switch to an unsafe whole-file write or to another computer.
4. **Keep cloud sessions working.** Cloud Computers install the new driver on their next driver call. Make sure
   sessions started by the old driver can still be read and cancelled.

This plan needs no Convex schema change. Host capabilities are stored as `v.any()`, and so are the requests and
results passed to `convex/agents/localToolCalls.ts`. Its limits (700 KB per request and 800 KB per result) are above
the bridge protocol's. Convex does import the shared tool list, so production Convex must be deployed after the
matching web is live (`convex-workflow.md`).

Before rolling the server back, check which features installed hosts report: an older server would reject new names.
Keep accepting those names even if the tools are turned off.

## Testing

| Area | Must pass |
| --- | --- |
| Editing | Missing, repeated and overlapping text; several edits; `replaceAll`; Unicode, BOM, CRLF and final newlines |
| File safety | Stale files, partial reads, binary files, size limits, permissions, symlinks, failed renames, leftover files, and two edits at once |
| Recovery | Result lost after saving, then the same edit tried again: it never applies twice |
| Images | Wrong extension, damaged or oversized file, too many pixels, text-only model, saved-result access, and no image bytes in saved private transcripts |
| Terminal | Prompt and reply, REPL, full pipe, exit during a write, crash before and after sending, old offset, cancel, and sessions from the old driver |
| Permissions | Ask, Auto, no approval UI, full and narrow grants, shared rooms, outside apps, and approved folders |
| Versions | New server with an old host, new host with the new server, and no fallback to another computer |

Extend these tests:

- **Shared rules:** bridge protocol tests, `tool-groups.test.ts` and `tool-run-modes.test.ts`
- **Computers:** `local-tools.test.ts`, the private-thread tests and `computer-driver.test.ts`
- **Display:** `tool-call-description.test.ts` and `tool-labels.test.ts`
- **Server:** tool-building tests, plus new tests for running these tools

Run the package tests with `bun run test:agent-bridge-protocol`, `bun run test:agent-host` and
`bun run --cwd packages/overlay-sandbox-runtime test`. Run focused server tests, type checks and ESLint on changed
files. Test file and terminal behavior on both macOS and Linux. A skipped Linux process test isn't a pass.

### Real-task checks

Before Phase 1, pick 12 small coding tasks in a disposable test repository: single edits, repeated text, several
files, stale files, a failing test and a long file. Use the same prompts, starting commit and budget for at least one
Claude, one GPT and one other supported model. Run each task three times before and after the change. Record:

- tasks whose final tests pass, and any unwanted file changes;
- edit errors and whether the agent recovered;
- model calls, tokens, time and cost.

**Phase 1 passes if** no edit is lost, applied twice or cuts off a file; no model completes fewer tasks in total; and
median output tokens for editing existing files go down. Review every failed run, since the sample is small. If exact
replacement is a repeated cause of failure, compare it with a patch format on the same tasks before adding one. Check
the expected model cost with the owner before running the full set. Keep raw results private.

Then, on an opt-in PR Preview serving the current head, run these checks:

1. Edit a file and run its tests on a cloud Computer.
2. Change a file after the agent reads it. Its edit must fail and leave the newer version alone.
3. Open a screenshot saved as a file and check that the agent describes it correctly.
4. Start a simple prompt, approve the typed reply, and read the result. Also check that denying it sends nothing.

Use a signed Desktop build to repeat these in a synced thread on This Mac and in a private thread. Record each phase
separately as merged, deployed, released and verified.

## Not in this plan

- **Messaging or stopping child agents.** This affects durable runs, permissions and billing. Plan it alongside
  `CHIEF_OF_STAFF_HARNESS_AND_SURFACES_PLAN.md` and `NEVER_STOP_RUNS_PLAN.md`.
- **Code Mode.** Running model-written code that calls tools needs its own security, approval, billing and replay
  design. Test it as a separate experiment once these tools are stable.
- **A new operating-system sandbox.** Approved folders limit the file tools and where commands start, but shell
  commands aren't sandboxed. This plan doesn't change that.
- **Separate read, grep, glob or code-intelligence tools.** This plan improves the existing read tool. Searches still
  use the shell.

## Docs and finishing up

In each phase, update `tool-catalog.md` and `CHANGELOG.md`, plus these docs when their area changes:
`computer-desktop-driver.md`, `local-computer.md`, `private-threads.md` and `surfaces.md`. Check
`AGENT_FILES_AND_TOOL_ROWS_PLAN.md` before changing tool rows.

Phase 4 is measured above. Once phases 1–3 are released and accepted, move any unfinished work to `todos.md` and delete this plan.

## Decisions

Approved by the owner: phases 1–3, edits that require the file's current revision, and approval in Ask for every
terminal input. Phase 4 was measured and isn't recommended; it was never approved.

Found while building: an approval ends a private thread's turn, and every turn's end stopped all terminal sessions on
the computer. Typed input could never have reached its session. Threads now stop only their own sessions, and keep them
while an approval is pending.
