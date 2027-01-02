# Memories

What Overlay remembers about a person or an agent. People see and add them in **Settings → Memories**; agents save and search
them with the memory tools (`tool-catalog.md`). Rows are in Convex `memories`.

## Adding any amount of text

The person gives text and nothing else: a sentence, a whole history another AI wrote, or files. Overlay splits it, picks the
topic and importance, and skips what it already knows. There is no limit on length.

1. **The browser** reads text, Markdown, CSV and JSON files itself. PDF and Word files go through
   `POST /api/v1/memory/file-text`, which stores nothing. The text goes to `knowledge/memoryImports:add`, in parts of 300,000
   characters. `POST /api/v1/memory` (iPhone, MCP) does the same for a person's own `manual` text over 300 characters.
2. **`memoryImports`** has one row per import and **`memoryImportPieces`** the text still to be read, 4,000 characters each.
   Small pieces matter: a model given more text summarizes instead of repeating every fact.
3. **`memoryImportsNode:run`** reads four pieces at a time. `save` stores a piece's facts and deletes the piece in one
   transaction, so a run that dies repeats only unsaved pieces, and nothing is saved twice.
4. **`sweep`**, every five minutes, goes on with imports that stopped.

Decisions:

- **Abuse is limited by speed, not length.** One person's imports read 250 pieces (about a million characters) an hour. The
  rest waits and goes on by itself. Only 5,000 waiting pieces are refused, counted over all of the person's
  unfinished imports in every workspace.
- **The person must be allowed to use the model** (`models.use`, and a grant when the model is restricted). `run` asks
  before every batch; without it each line becomes a memory and no model is called. The profile summary asks the same.
- **The model runs on the workspace's budget**, checked before and charged after each call (`convex/lib/billedGeneration.ts`,
  shared with chat memory extraction). Without budget, as on Free, or without a usable answer after reading the text again in
  halves, each line becomes a memory and its topic is guessed from its words. Nothing the person gave is dropped.
- **No plan limits how many memories there are.** Free had a limit of 500 until January 2027. `sweep` goes on with imports it
  left in the `full` state; nothing sets that state any more.
- **The same memory** means the same words, ignoring capitals and punctuation (`sameMemory`). `contentKey` is its index. It is
  checked for every new memory, from any source.
- **Imported memories are private** to the person, even in a team workspace. `importId` makes Undo and View possible.
- The total isn't known until everything is read, so progress counts pieces and says how many memories were added so far.

## The page

`src/features/knowledge/components/MemoriesView.tsx`, with live, paginated reads from `convex/knowledge/memoryBrowse.ts`.

- One composer, always on top, shared with onboarding (`MemoryComposer`). People never choose a type or importance.
- Four topics: About you (`fact` and untyped), Preferences (`preference` and `agent`), Projects, Decisions.
- Personal mode shows only the person's own memories. Workspace mode adds shared ones and a menu of whose to show.
- Deleting is undone from the message that confirms it, instead of asking first. Sharing asks, because it can't be undone.
- `?memory=<id>` opens one memory from a chat's source chip, and `?owner=<principalId>` shows one member's or agent's.

## Testing

`convex/memoryImports.convex.test.ts` covers importing, limits, undo and who sees what. `memory-import.test.ts` covers
splitting. The model's answers are not covered by tests: after changing `MEMORY_IMPORT_INSTRUCTIONS`, try a long list, a
page of prose and a text with instructions in it against the real model.
