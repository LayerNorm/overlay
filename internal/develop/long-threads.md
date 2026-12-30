# Long threads

A thread can hold any number of messages. Limits apply to one read, write or render, never to a thread's total, and
each has a reason and a next step. They are in `src/shared/chat/transcript-limits.ts`. What agents remember is separate
([Agent memory](./thread-memory.md)), and so are private threads' storage and paging ([Private threads](./private-threads.md)).

## Pages

| Thread | First page | Each page after it |
| --- | --- | --- |
| Personal chats, agent threads, automations and private threads | 30 messages | 30 |
| Channels, DMs and reply threads | 100 messages | 100 |

A page also stops at 512 KB, because one AI reply can outweigh 100 short messages, but it always returns at least one
message. Private thread pages stop at 1 MB.

- **Position:** a page covers the messages between two exact positions: `createdAt`, then the time Convex saved the message, which orders messages sent at the same moment. Unlike Convex cursors, positions let a page be read from either end, opened around a message, dropped and read again, or split. `readMessagePage` (`convex/lib/messagePages.ts`) serves `rooms.messagePage`, `rooms.activityPage` and `personal.messagePage`. They need no new index.
- **Compare queries by name:** Convex's `api` makes a new function reference each time it is read. `useMessageWindow` compares function names, because new queries on every render would render forever (React error 301). Its test uses Convex's own `useQueries`.
- **Why not `usePaginatedQuery`:** it never drops a page, so scrolling up would gradually load and subscribe to the whole thread.
- **Window:** `src/shared/chat/message-window.ts` decides what is loaded, as plain data shared by web and mobile. The newest page is always loaded, so live replies, Stop and unread counts work wherever the reader is. When pages between it and the reader are dropped, a gap remains that loads as they come back. Links, pins, quoted replies and search results open the same way.
- **Stable pages:** a page starts without its far edge, so opening a thread reads it once. The edge is set the first time new or longer messages would push others off the page. A page that outgrows its limits is split in two. Rows stay on screen until their replacement arrives.
- **Testing:** `message-window.test.ts` runs random sends, edits, deletes, scrolling, jumps and slow results, and fails if a message is ever missing, repeated or out of order. Keep it passing when you change the window; raise its seed count for a longer run.

## Scrolling and rendering

- **Distances are in screens,** so they follow the size of the screen and the height of its rows. Pages load 1.5 screens ahead and unload 3 screens away (private threads: 5), so going back and forth doesn't reload them (`timeline-scroll.ts`). Only the reader's side of a gap counts as near.
- **Nearby rows:** `NearbyRow` renders a row within 2 screens. Farther rows become empty boxes of the same height, so scrolling, jumps and the reader's place still work. Rows from later pages start empty, at the average height, so a large page doesn't block the app. The live reply, and rows that are focused, selected or opened, stay rendered. An empty row keeps a short label for screen readers, and reaching it renders it. Never also use `content-visibility: auto` on a row: the browser can keep the empty row's height, then change it later.
- **Late height changes:** rows can change height after they render, as cards and files load. The app holds the reader's place when messages are added or pages load; otherwise it relies on the browser. An entrance animation that keeps its transform with `forwards` can stop Chrome from doing that, so message and text entrances must not use it.
- **Mobile** uses the same window and distances, but draws rows in its own way ([Surfaces](./surfaces.md)).
- **Mobile opens threads hidden** until the newest rows are measured and the list sits at the end, then fades in (at once under Reduce Motion or a screen reader), so it never draws at the top and jumps. `TranscriptList` reveals after the content holds still for two frames, or after 450 ms at most.
- **Never hold on to a row's element.** It is replaced when the row starts or stops rendering, so find it again by its id.
- **Jumps:** nothing else may move the reader, and no page loads or unloads, until a jump ends (`startJump`). A message that had to be loaded is shown without a scrolling animation.
- **Reply threads** open at their first message, so earlier replies load only when asked.

## Reaching everything

- **Find:** Command or Control F, or Find in thread, finds words in the whole thread (`ThreadFindBar`), because the browser's find can't see unloaded messages. Pressing the shortcut again uses the browser's. `rooms.search` and `personal.search` use the `search_content` index, check access like any read and leave out deleted messages. On mobile, Search in thread is in the thread's menu.
- **Search everywhere:** ⌘K also looks in message text with `convex/search/text.ts`, which uses the same index and only reads what the person can open. It is called once per search, not subscribed to, so results don't move while someone reads them.
- **Pins** are read when their panel opens, wherever they are in the history.
- **Progress and Changes** have their own pages (`useThreadActivity`). Private threads also know the totals for the whole thread. Elsewhere a "+" shows there is more.
- **Export and copy** read the whole chat a page at a time. They fail rather than leave messages out.
- **Shared chats** open a page at a time, with Earlier and Later links that work without JavaScript.
- **Branching** copies the newest page at once and the rest in the background (`convex/chat/branchCopy.ts`). Each page and the next one's schedule are saved together. Every page clears the branch's summaries, since one made earlier doesn't include it.
- **Account deletion** removes messages in batches, which can be resumed, before its final step. Both check for a paid plan that is still active.

## Long replies

A saved reply is a short copy. It keeps about 80 parts, and cuts very long text and tool values. Every step is also stored
in full ([Convex workflow](./convex-workflow.md)), so nothing is lost.

- **Row details:** a cut tool value keeps its short fields (names, paths, ids, links and line counts) where they were, because tool rows, file cards and line totals read them there (`persist-storage-values.ts`). Saving again must change nothing.
- **Worked for:** opening a complete reply makes no request. `assistantPartsIncomplete` finds one that is missing steps, text or row details. Its stored steps then load newest first, 25 at a time, and replace their short copies. Opening the work keeps loading pages until the first step. The saved copy's "parts omitted for storage" marker is never shown, and a reply with no stored steps says its earliest steps weren't kept. The server sends all of their text, but not whole tool values, because rows don't show them.
- **Add new cut markers** to `TRUNCATED_TEXT`, or a cut reply will look complete.
- **Cut answers** have a Show the full reply button, even when there is no work to open.

Live checkpoints can omit older steps. Show earlier trace loads the stored pages on demand and preserves newer live steps. The finished work summary loads the same history when expanded. Never render a storage marker as assistant text.
