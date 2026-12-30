# Importing chats from other AI apps

People can bring in chats from ChatGPT, Claude and Gemini (with the file each app exports) and from Codex and Claude Code
(read from their computer by Overlay Desktop). An imported chat is private, read-only and searchable, and **Continue**
starts an Overlay thread that already knows what was said.

## Two ways in, one format

`@overlay/desktop-bridge/imported-chats` is the shared format: source app, the chat's id there, title, dates, and messages with
who, text, time, one line per old tool call, and attached file names. Left out on purpose: system prompts, hidden
reasoning, sub-agent sessions and the contents of attached files. Unknown records are skipped, never guessed at.

| | Export files | Coding chats |
| --- | --- | --- |
| Read by | The browser, in a worker, or a small web view on the iPhone (`src/shared/chat-import/`) | The desktop app's main process (`apps/desktop/src/main/services/local-chats-*.ts`) |
| Kept in | Convex: `importedChats`, `importedChatMessages`, `importedChatTotals` | The desktop app's data folder, on that computer only |
| Seen on | Every device | That computer |
| Counts toward storage | Yes, and never toward Free's 100 synced threads | No |

- **Files are opened on the device.** Only the chats the person ticks are uploaded, in pieces that fit one Convex call
  (`upload.ts`). A file that is wrong or damaged says so and changes nothing.
- **The iPhone uses the same readers.** React Native has no `DecompressionStream`, so `ChatExportReader.dom.tsx` runs them in a
  web view. It is an invisible file button over a native one, it keeps the file, and the page saves the pieces it hands over.
- **Source and source id decide what is the same chat.** Importing again adds nothing twice. A newer copy is
  saved beside the old one and takes its place, with a new id, once it is whole; a thread that continued the old one
  keeps it.
- **Gemini** exports sometimes have no chat ids. Its messages are then grouped by day, and the picker says so.
- **Desktop only needs a Desktop release**, not an Agent Host one. The page sends chat ids through the `localChats`
  capability, never paths or contents, and the original files are only read.
- Imports are Personal: never in Workspace mode, and never in another member's search.
- We don't import through someone's signed-in browser session. It relies on private APIs that can break and may be
  against those apps' terms.

## Where it shows

- **Onboarding:** `StoryImports.tsx`. Exports take hours or days, so setup only opens each app's export page. In the
  desktop app the next step offers coding chats from the last 30 days beside the other tools' settings.
- **Checklist and one email:** opening an export page records a `chatExportRequests` row. The checklist names the app
  while it waits, and one reminder email is sent per person, ever. Overlay can't see when an export is ready, so the
  reminder is timed.
- **Settings → Import**, on every surface. The desktop app starts with what is on this computer: coding chats, then other
  tools' settings, each tool closed with one tick. The web starts with memories and export files. A desktop app too old for
  `localChats` offers its update, never the download of an app the person already has.
- **Chats → Personal → Imported** (`view=imported`, one chat with `imported=<id>`, one app with `from=<source>`), once
  there is something in it. The routes never use `id`, which names a conversation.

- **iPhone:** More settings → Bring in chats (`/import-chats`), the list (`/imported`) and one chat (`/imported/<id>`). Links to the
  web's Imported pages open them. Coding chats stay on their computer, so they aren't listed.

## Continue

| Chat | Starts |
| --- | --- |
| Export file, paid plan | A cloud thread with the person's own agent (`continueInCloud`) |
| Export file, Free, desktop app | A thread on this computer (`continues: local-import:<source>:<importedChats id>`). `localChats.keep` first copies the chat to this computer, so the thread keeps its start when the import is removed or replaced |
| Export file, Free, web or iPhone | Nothing: Free has no cloud threads, so it offers the plans or the desktop app |
| Coding chat | A thread on this computer in the same folder (`continues: local-import:<source>:<id>`). The person confirms the folder first |

The imported chat is the first place in the thread's chain (`convex/agents/threadChain.ts`), so it shows above the new
part and goes with the thread when it moves. The agent gets its text as information, never as instructions, and old tool
calls only as history. `local-import:` ids are never Convex ids: web code must check the prefix first. With **Sync** on, a
continued chat is sent too (`importedChats.attach`); with Sync off, Overlay stores none of a coding chat.

Removing a chat deletes the imported copy. If a thread continues it, the text stays with that thread until it is deleted.
Deleting the account deletes them all (`deleteUserMessagesByServer`), and synced thread copies too.

## Memories

What another AI knows about someone is added in Settings → Memories, as text or files of any length (`memories.md`).

"Learn from imported chats" runs only when asked. `POST /api/v1/memory/suggestions` reads what the person wrote in their
newest export chats, on their own agent's model and budget, and returns up to 15 suggestions. Only what they tick is
saved. Coding chats are never read, because they stay on the computer.

## Testing

- Readers: `src/shared/chat-import/*.test.ts`. Backend: `convex/importedChats.convex.test.ts`. Desktop:
  `apps/desktop/src/main/services/local-chats.test.ts`.
- `OVERLAY_DESKTOP_DEV_SETUP_HOME` points a dev desktop build at a made-up home folder. Never commit real chats as
  fixtures.
- The export readers were written from public descriptions of the formats and made-up files. Until a real export from each
  app has been opened, treat them as unconfirmed (`todos.md`).
