import { DatabaseSync } from 'node:sqlite'

/**
 * The database of private threads. Version 2 (Agent Host 0.10.0) adds pages, activity and search. It only adds to what
 * older versions saved, so an older host can still read and write the file: the triggers live in the database and keep
 * the derived tables right, and `unindexed = 2` marks every message an older host saved, which this version then indexes.
 */
const SCHEMA_VERSION = 2

const TABLES = `
  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    title TEXT NOT NULL,
    folder TEXT,
    model TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS threads_owner ON threads (user_id, workspace_id, updated_at);
  CREATE TABLE IF NOT EXISTS messages (
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    id TEXT NOT NULL,
    body TEXT NOT NULL,
    PRIMARY KEY (thread_id, position)
  );
`

/**
 * A thread's text is searched in its own table, `search_<searches.id>`, made when it is first needed. Dropping one
 * table deletes a thread's text and every word of it at once, however long it was, and a search can't reach another
 * thread. Each row is a piece of what was `said`, or of a tool call the agent has `done`: people search only what was
 * said, and agents search both.
 *
 * `unindexed` is 0 when a message's tool calls and text are indexed, 1 when its text isn't yet and 2 when neither is.
 * SQLite keeps 0, 1 and "nothing" in the start of a row, so reading it or `from_user` doesn't read the message.
 * Everything else here is derived from `messages`.
 */
const DERIVED = `
  CREATE INDEX threads_page ON threads (user_id, workspace_id, updated_at, id);
  CREATE INDEX messages_id ON messages (thread_id, id, position);
  CREATE INDEX messages_unindexed ON messages (thread_id, position) WHERE unindexed > 0;

  CREATE TABLE tool_calls (
    thread_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    part INTEGER NOT NULL,
    path TEXT,
    added INTEGER,
    removed INTEGER,
    PRIMARY KEY (thread_id, position, part),
    FOREIGN KEY (thread_id, position) REFERENCES messages(thread_id, position) ON DELETE CASCADE
  ) WITHOUT ROWID;
  CREATE TABLE edits (
    id INTEGER PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    calls INTEGER NOT NULL,
    added INTEGER NOT NULL,
    removed INTEGER NOT NULL,
    UNIQUE (thread_id, path)
  );
  CREATE INDEX edits_page ON edits (thread_id, id);
  CREATE TABLE activity (
    thread_id TEXT PRIMARY KEY REFERENCES threads(id) ON DELETE CASCADE,
    calls INTEGER NOT NULL,
    files INTEGER NOT NULL,
    added INTEGER NOT NULL,
    removed INTEGER NOT NULL
  );
  CREATE TRIGGER tool_calls_added AFTER INSERT ON tool_calls BEGIN
    INSERT INTO activity (thread_id, calls, files, added, removed)
      VALUES (new.thread_id, 1, 0, coalesce(new.added, 0), coalesce(new.removed, 0))
      ON CONFLICT (thread_id) DO UPDATE SET
        calls = calls + 1, added = added + excluded.added, removed = removed + excluded.removed;
    INSERT INTO edits (thread_id, path, calls, added, removed)
      SELECT new.thread_id, new.path, 1, new.added, new.removed WHERE new.path IS NOT NULL
      ON CONFLICT (thread_id, path) DO UPDATE SET
        calls = calls + 1, added = added + excluded.added, removed = removed + excluded.removed;
  END;
  CREATE TRIGGER tool_calls_removed AFTER DELETE ON tool_calls BEGIN
    UPDATE activity SET calls = calls - 1, added = added - coalesce(old.added, 0), removed = removed - coalesce(old.removed, 0)
      WHERE thread_id = old.thread_id;
    UPDATE edits SET calls = calls - 1, added = added - old.added, removed = removed - old.removed
      WHERE thread_id = old.thread_id AND path = old.path;
    DELETE FROM edits WHERE thread_id = old.thread_id AND path = old.path AND calls <= 0;
  END;
  CREATE TRIGGER edits_added AFTER INSERT ON edits BEGIN
    UPDATE activity SET files = files + 1 WHERE thread_id = new.thread_id;
  END;
  CREATE TRIGGER edits_removed AFTER DELETE ON edits BEGIN
    UPDATE activity SET files = files - 1 WHERE thread_id = old.thread_id;
  END;

  CREATE TABLE searches (id INTEGER PRIMARY KEY, thread_id TEXT NOT NULL UNIQUE);
`

/**
 * Older versions could save replies without an id, or two messages with the same one. The id column is the message's
 * id from now on, so only it changes; saved text is never rewritten. The first of two keeps its id, which a saved
 * summary may name. Checked only for threads an older host has written to.
 */
const REPAIR_IDS = `
  UPDATE messages SET id = 'msg_' || lower(hex(randomblob(16)))
  WHERE (thread_id, position) IN (
    SELECT thread_id, position FROM (
      SELECT thread_id, position, id, row_number() OVER (PARTITION BY thread_id, id ORDER BY position) AS copy
      FROM messages WHERE thread_id IN (SELECT thread_id FROM messages WHERE unindexed > 0 AND unindexed = 2)
    ) WHERE id = '' OR copy > 1
  )
`

/** Opens the file, bringing an older one up to date in one transaction, so stopping halfway changes nothing. */
export function openPrivateThreadsDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    inTransaction(db, () => {
      const version = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version)
      if (version > SCHEMA_VERSION) {
        throw new Error('These private threads were saved by a newer version of Overlay. Update Overlay to open them. Nothing was changed.')
      }
      if (version < SCHEMA_VERSION) {
        db.exec(TABLES)
        // 0.7.0 added the summary of a thread's older messages.
        addColumn(db, 'threads', 'summary', 'TEXT')
        addColumn(db, 'threads', 'summary_through', 'TEXT')
        addColumn(db, 'messages', 'from_user', 'INTEGER')
        // Counts changes, so pieces of two versions of a large message are never mixed.
        addColumn(db, 'messages', 'revision', 'INTEGER NOT NULL DEFAULT 0')
        addColumn(db, 'messages', 'unindexed', 'INTEGER NOT NULL DEFAULT 2')
        db.exec(DERIVED)
        db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
      }
      // The agent's plan. Outside the version check, so files already at version 2 get it too. Older hosts ignore it.
      addColumn(db, 'threads', 'plan', 'TEXT')
      // The person's cloud thread this one continues, after they moved it to this computer. Older hosts ignore it.
      addColumn(db, 'threads', 'continues', 'TEXT')
      // What was said in that cloud thread, so a summary that covers a deleted turn can start again from it.
      addColumn(db, 'threads', 'earlier', 'TEXT')
      db.exec('UPDATE threads SET earlier = summary WHERE earlier IS NULL AND continues IS NOT NULL AND summary_through IS NULL')
      db.exec(REPAIR_IDS)
      repairSearch(db)
    })
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

/** An older host doesn't know about search tables: drop those of threads it deleted or wrote to. The latter are made again. */
function repairSearch(db: DatabaseSync): void {
  const written = 'SELECT thread_id FROM messages WHERE unindexed > 0 AND unindexed = 2'
  const stale = db.prepare(`SELECT id, thread_id FROM searches WHERE thread_id NOT IN (SELECT id FROM threads) OR thread_id IN (${written})`)
    .all() as { id: number; thread_id: string }[]
  for (const search of stale) {
    dropSearch(db, search.thread_id)
    db.prepare('UPDATE messages SET unindexed = 1 WHERE thread_id = ? AND unindexed = 0').run(search.thread_id)
  }
}

/** The table a thread's text is searched in, or null. `create` makes it. */
export function searchTable(db: DatabaseSync, threadId: string, create = false): string | null {
  const find = () => db.prepare('SELECT id FROM searches WHERE thread_id = ?').get(threadId) as { id: number } | undefined
  if (!find() && create) {
    const { lastInsertRowid } = db.prepare('INSERT INTO searches (thread_id) VALUES (?)').run(threadId)
    db.exec(`CREATE VIRTUAL TABLE search_${Number(lastInsertRowid)} USING fts5(said, done)`)
  }
  const found = find()
  return found ? `search_${Number(found.id)}` : null
}

export function dropSearch(db: DatabaseSync, threadId: string): void {
  const table = searchTable(db, threadId)
  if (table) db.exec(`DROP TABLE ${table}`)
  db.prepare('DELETE FROM searches WHERE thread_id = ?').run(threadId)
}

function addColumn(db: DatabaseSync, table: 'threads' | 'messages', name: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (!columns.some(column => column.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`)
}

export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
