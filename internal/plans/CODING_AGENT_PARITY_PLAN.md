# Coding agent parity

Status: All four phases are built on `claude/coding-agent-parity` with tests: not merged, released or deployed.
Phase 1's cloud part ships with the web. Everything in the Agent Host (Phase 1 on a Mac, and Phases 2–4, which turned out
to be private-thread features) reaches people only after an Agent Host release and a Desktop pin bump, and hasn't been
tried in Overlay Desktop. The Linux download was only checked on a preview's cloud Computer.

## Goal

Compared on 2026-12-02 with Claude Code, Codex, fx and pi, Overlay agents match them on reading, editing, the shell,
web, images and plans, and lead on browser and desktop control. They lacked reliable fast search, and private threads
lacked sub-agents, diagnostics and undo.

## Why revisit search

`CODING_TOOLS_PLAN.md` skipped grep and glob tools because agents search with `rg` in the shell. That still holds, but
**`rg` may not be installed**. On the owner's Mac it wasn't, and `grep -r` searched this repository for over 3 minutes
without finishing. `rg` took 0.19 seconds.

## Phases

| # | What was built | Where |
| --- | --- | --- |
| 1 | Pinned `rg` 16.0.0 and `fd` 10.5.2, checksum-checked, and `AI_AGENT=overlay` for agent commands | Agent Host and cloud Computers |
| 2 | `explore`: a short-lived read-only helper, plus a read-only `computer_search` | Private threads |
| 3 | `computer_check`: the project's own tsc and ESLint for changed files | Private threads |
| 4 | Per-turn file copies and **Undo last file changes** | Private threads |

Details: `tool-catalog.md`, `local-computer.md`, `private-threads.md`.

### Decisions

- **Downloaded, not shipped in the package.** The host fetches the projects' own release builds on first use instead
  of adding 8 MB per platform to npm and Desktop. They go at the end of PATH, so a person's own copy wins.
- **Cloud agents already had sub-agents** (`harness_delegate`), so Phase 2 targeted private threads, which had none.
- **Read-only search needed its own tool**, as the plan feared: `rg --pre` runs programs, so a shell command can't be
  proven read-only. `computer_search` builds its own arguments and needs no approval; explorers get only it and the
  file readers.
- **Checks run project code** (ESLint configs, TypeScript plugins), so they ask like a command in Ask mode.
- **Undo covers only the file tools,** and only the latest turn that changed files. Files changed since are left alone.

## Not planned

- **`codemode` (pi):** tracked in `todos.md`.
- **Paging large results:** shell output already has `outputPath`.

## Rollout

1. Merge: the web gets the cloud prelude and tool rows.
2. Publish Agent Host 0.12.0 (this PR prepares it), then bump Desktop's pin. Desktop shows Undo only when its bundled host names
   `overlay-private-thread-undo`.
3. In Desktop, check on a Mac without Homebrew: `rg`, `fd` and `AI_AGENT` in a command; `explore`; `computer_check`;
   and Undo, including a file changed since.
