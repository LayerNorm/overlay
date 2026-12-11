# Switch a thread between the cloud and this computer at any point

Status: All five phases built on branch `claude/mid-thread-switch` (draft PR, tested on its preview and a local desktop build before merge). Phase 4 keeps round trips one thread by linking each place to the last, not by returning to the first conversation (see below). The Agent Host and desktop releases that carry the computer side are not published yet: they wait for the owner to try them.

## What was approved

- Where the agent loop runs (the cloud, or this computer) can change at any point in a thread, not only before the first message.
- To the person it stays one thread. Earlier messages stay visible, and a centred status line with no divider lines marks each move, for example "Moved to MacBook Pro · Payroll folder copied down · Synced".
- Moving to the computer turns Sync on by default. Sync can be turned off, and then the thread isn't visible on the web.
- A folder from Files is copied down to the computer.
- Moving to the cloud while the thread uses a folder on the computer first asks to sync that folder to Files. After that, the cloud thread uses the Files folder.

## Why it's more than lifting a lock

A thread on this computer keeps its transcript in the desktop Agent Host. A cloud thread keeps its transcript in Convex. The host is the source of truth, and the page never sends history (`internal/develop/private-threads.md`). So a move hands the history across in one of two ways:

- **To the cloud:** a synced copy, which already exists (Continue in the cloud).
- **To the computer:** the desktop main process fetches it with the person's session. Nothing does this today.

## Phases

1. **Move to the cloud (web and Convex only).** Covers:
   - `localThreadCopies.moveToCloud`. It syncs first, sets the new thread's Files folder, and records `movedTo`.
   - The confirmation before syncing the folder to Files.
   - The earlier messages shown read-only above the cloud transcript, with the status line.
   - The sidebar hides the moved local row, and the old link redirects.
   - `stop` keeps a moved copy's messages.

   Tests:
   - Extend `convex/localThreadCopies.convex.test.ts`.
   - Add a test for the switch hook.

2. **Copy a Files folder down to the computer (server only).** A route like `agent-environments/[id]/copy-from-files`. It reuses `copyFolderIn` and records the copied files' hashes, so later mirrors update those files instead of duplicating them.

3. **Move to the computer (host, then desktop, then web).**
   - The host's `create` takes `continues` and `earlier`. `earlier` is stored as the thread summary and fetched by the desktop main process from a new owner-only route.
   - Desktop releases need a new capability name for this.
   - A conversation that has moved refuses new cloud runs.
   - Sync starts on.
   - Release order: Agent Host on npm first, then the desktop pin, then the desktop release (the "Releases" section of `private-threads.md`). Publish only after the owner tries it.

4. **Round trips.** A thread moved more than once stays one thread. Built as links: each move starts a new place linked to the last, and every place shows, and hands its agent, all earlier parts in order; old links open the newest place; deleting deletes every place (`convex/agents/threadChain.ts`). Returning to the first conversation would mean splicing the computer's messages into a paged cloud transcript, for no difference the person can see.
5. **Free plan gate.** Free workspaces can't choose Cloud. The Cloud option opens the upgrade dialog, and the server refuses cloud runs on Free. Update `pricing-tiers` notes and `workspace-billing.md`.

## Owner decisions (2026-12-11)

1. **It's one thread.** Switching to the computer simply continues the thread. The earlier cloud messages stay part of it, whether Sync is on or off. They are neither hidden nor deleted.
2. **Free plan: local threads only.** On Free, a thread can't run in the cloud at all. Choosing Cloud, whether at the start or mid-thread, opens the upgrade dialog. This replaces the question about the free sync limit.
3. **Moving to the cloud deletes the thread left on the computer.** The old link redirects to the cloud thread.
4. **Folder history:** mirroring a folder back to Files may replace changed files with new file rows for now. Keeping versions is a later change.

## Docs to update when it lands

- `private-threads.md` and `thread-folders.md`: remove "fixed after the first message" and `THREAD_WORK_LOCKED`.
- `local-computer.md` and `desktop-web-shell.md`: the new host capability.
- `CHANGELOG.md`.
