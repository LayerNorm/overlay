# Unlimited threads

Status: approved 2026-12-01. Web, Convex and Agent Host 0.10.0 released. Desktop 0.9.0 and mobile await release. Signed-in production check pending. Replaces Phase 5 of `UI_RESPONSIVENESS_PLAN.md`.

## Goal

A thread never becomes too long to open, continue, search or branch.

## Rules

1. **Limit each operation, never the total.** Every page has a next page. Split oversized content; never cut it.
2. **Every limit needs a reason:** platform, measured performance, security or spending. Put it in one shared file. Reaching it must leave a way forward.
3. **Work depends on what's visible or new,** not thread length.

## Loading

| Thread | First load | Scrolling up |
| --- | --- | --- |
| AI: chats, agents, automations, private | 30 messages | 30 more |
| Channels and DMs, including reply threads | 100 messages | 100 more |

- A page also stops at a measured byte budget, because one AI reply can outweigh 100 DMs. Oversized messages load in parts.
- Load the next page early, without moving the reader.
- Prefetch, cache and live queries use the same sizes. Choose them by thread type.
- **Render only rows near the screen and unload distant pages,** including their live subscriptions. Screen and row heights decide how many stay.

## Phases

Ship separately, in this order.

### 0. Crash fix (web)

Measure a user message when it mounts, its content changes or it resizes, not on every render. Add the existing 66 ms throttle to private threads. Test 3,000 queued chunks and edits to collapsed messages.

### 1. Load pages everywhere (Convex, web, mobile)

- Apply the loading table. Mobile personal chats load everything today.
- Links, search results and pins open a page **around** a message, then load either way.
- Progress and Changes read only loaded messages. Give them their own paged data **before** reducing page sizes, or older work disappears.
- **"Worked for":** save file names, line counts and links before shortening a reply. If the saved copy is complete, expanding makes no request. Otherwise, page in what's missing, including older replies' lost details. Load full tool output only when opened. Keep stored full traces.
- Replace whole-thread reads in `getMessages`, `deleteTurn`, `addMessages`, `watchMessages` and public sharing.

### 2. Private threads (Agent Host, desktop, web)

- `get` returns a page. `send` takes only the new message or approval answers; the host reads history from SQLite. This removes the 2,000-message limit.
- Save only changed messages. Saving 50,000 sample messages takes about 1 second today.
- Page the thread list, which hides threads past 500.
- Add a bridge capability. Publish the host, then release desktop. Web deletes the old path once the minimum supported desktop has the new one.

### 3. Agent memory (server, Agent Host)

- Replace the 24-message limit and 100-message load. Fill the model's real token budget with the saved summary, then recent messages.
- Update summaries incrementally. Let agents search and read the originals, with the same permissions as the thread.
- Get context sizes from the provider or catalog. Use a safe fallback when unknown.

### 4. Render only nearby rows (web, mobile)

- Try one shared virtual list on the hardest cases first: streaming, changing row heights, older pages and jumps.
- Keep the active reply, focused row and selected text mounted. Support screen readers. Browser find can't see unloaded messages, so add in-thread search.

### 5. Keep everything (Convex, web)

- Page long replies from their stored full traces; split others across records. The 80-part, 160,000-character, 500-step and 4-million-character cuts must not lose content.
- Branch and delete in resumable batches, without the 500-message branch limit.
- Show shared threads one page at a time.

### 6. Long runs (Agent Host)

Replace private threads' 60-step limit with Stop, existing budget checks and stuck-run detection that pauses and asks. Ship detection first. Cloud runs stay in `NEVER_STOP_RUNS_PLAN.md`.

## Acceptance

Test 100, 10,000 and 100,000 messages, plus one very large reply, on web, desktop and mobile where supported:

- After the first page loads, opening, typing and streaming at 100,000 stay within 10% of 100.
- Aim for 60 fps and no tasks over 50 ms. Report misses; never limit history to hide them.
- Expanding complete replies makes no request; shortened ones still show every step.
- Scrolling to the oldest message and back keeps page elements, memory and subscriptions bounded, without jumps.
- Private sends and saves scale with new content only.
- Every message can still be reached, searched, linked and branched from; content saved after Phase 5 is complete.
- Agents can find a fact from message 1 without exceeding the model's context.
- Permission changes and deletions also apply to unloaded pages, summaries and search.

Test web and Convex on Preview, and desktop in a signed release.
