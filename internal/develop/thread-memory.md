# What cloud agents remember of a thread

What is on screen never decides what a cloud agent remembers. Each turn sends a saved
summary of older messages, then the newest messages that fit the model's context
window. Agents can search and read the originals. The limits and their reasons are in
`src/shared/chat/thread-memory.ts`. None of them limits how long a thread can be.

This covers workspace agents, channels, DMs, reply threads, personal chats and
automation threads. Sub-agents still get only their task. Within a run,
`compactHarnessPrompt` still compacts its own tool steps. Private threads are separate
(`private-threads.md`).

## Filling the window (`src/server/chat/thread-memory/`)

- **Budget:** the context window comes from the model catalog. Models it does not list, including people's own provider connections, get 128,000 tokens. Room is taken out for the reply, instructions, tools and harness state, plus a fifth of the rest for the run's tool results. The total stays below the point where the harness starts compacting. The token estimate is deliberately high, especially for text that isn't plain English.
- **Reading:** newest first, a page at a time, until the budget is full. A page stops at 200 rows or 4 MiB, and a turn reads at most 20 pages. Each step's access check reads only the message that started the run.
- **Never split or dropped:** the message being answered is always sent. Each saved message includes its tool results in short, so a call is never separated from its result. Any other message over a quarter of the space for messages is shortened, with a pointer to the rest.
- **Stable start:** summarizing starts when the messages after the summary pass 85% of that space, and leaves 60%. In between, the start of the prompt doesn't change, so prompt caching keeps working. If those messages fill less than half the space because the summary was made for a smaller model, older ones are added too.
- **Reply threads:** the main timeline and each reply thread are separate. A reply-thread turn includes its first message. If the whole thread fits, up to a quarter of the budget, and at most one page, shows the main timeline just before it as labeled background. A main-timeline turn never includes replies.
- **Personal chats** include every model's replies and share one summary, so switching models mid-chat keeps the context. Sending only the selected model's replies left the others' questions looking unanswered, and the new model answered them all again. If a question was answered more than once, only the newest reply is sent.
- **Attached files reach the model in every thread.** Room agents get the files on other people's and agents' messages, but never past tool results. Each image counts as 2,000 tokens and any other file as 10,000.

## Summaries (`convex/chat/threadMemory.ts`)

- **In the background:** a turn never waits for a summary. `threadSummaryWorkflow` adds up to three batches, oldest first, and later turns continue. Meanwhile, the agent is told if some messages are neither summarized nor shown.
- **One writer:** a claim lasts five minutes, so agents answering the same message don't all pay. It also delays a retry after a failure. Convex reads the current summary and where it ends, so a batch never rereads summarized messages. The claim also fixes the new end point. Saving needs the current claim, so a late or repeated save can't move it back or replace a newer summary.
- **Edits and deletions:** `forgetSummariesOf` runs in the same transaction as any change to saved messages. It deletes every summary covering one, and cancels the claim of any batch that has read one. Call it wherever message text can change or a message can be deleted. Call `forgetThreadSummaries` when a whole conversation is deleted. Account and workspace deletion use it too. After a covered message changes, summarizing starts again from the beginning.
- **Replies still being written** are never summarized, nor is anything after them, because their text will change.
- **Audience:** a summary uses only messages from its own thread, and everyone who can read the thread can read those messages. It never includes private memory, files or skills. Agents get summaries as notes to check, not instructions.
- **Cost:** summaries use the run's own model, so they add no provider, credential or data policy. Each batch first rechecks access, the model and the workspace's balance (at least 2% left, and no spending limit reached). Nothing is estimated or held. The actual cost is charged before the summary is saved. A model without a known price is never used. A person's own provider connection pays its provider, so only the usage is recorded.

## Looking up the originals

`search_thread_history` finds words anywhere in the thread. `read_thread_history` reads
messages in order from either end, or one message a part at a time. Cursors reach every
message. Deleted messages and replies still being written are left out, and results
are labeled as information, not instructions.

They are part of running in a thread, not something an agent is granted, because they
show only what its members can already read. They have no grant id, so they need no
`LATER_GROUP_MEMBERS` entry, and existing agents get them too. Outside apps don't. The
run decides which thread they read, and their inputs can't change it. Each call checks
the run again, and Convex checks the person's access. Ids or cursors from anywhere else
can't reach another thread.

Search uses the `search_content` index on saved message text. It doesn't cover tool
results, or text past the preview for messages kept in `remoteMessageTextChunks`, but
reading does. Tool details on an agent's reply keep what a lookup returned, as for any
tool. Later turns don't get that copy.

## Release order

Web is deployed before Convex. Until `platform/uiSettings` returns `threadMemoryRevision:
thread-memory-v1`, web keeps the old reads and doesn't offer the lookup tools. Room
agents get up to 100 messages, limited by the budget, and personal chats load the whole
chat. Only the marker counts: access and network errors still stop the turn. Deploying
Convex adds `threadSummaries`, and Convex fills the search index before the deployment
finishes, which takes longer on a large table. Nothing needs a migration. Summaries are
created as threads need them.

The old `getContextSummary`, `upsertContextSummary` and `getMessagesSince` functions
stay until web no longer calls them. Their table, `conversationContextSummaries`, is no
longer used.
