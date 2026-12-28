import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { RunPlanItem } from '@layernorm/overlay-agent-bridge-protocol'
import type { ThreadSummary } from './private-threads-context.js'
import {
  DELETE_BATCH_SIZE,
  EDIT_PAGE_SIZE,
  INDEX_BATCH_BYTES,
  INDEX_BATCH_SIZE,
  MESSAGE_PAGE_BYTES,
  MESSAGE_PAGE_SIZE,
  MESSAGE_SEARCH_RESULTS,
  RECALL_EXCERPT_CHARACTERS,
  RECALL_PAGE_PIECES,
  RECALL_RESULT_CHARACTERS,
  RECALL_SEARCH_RESULTS,
  THREAD_PAGE_SIZE,
  TOOL_CALL_PAGE_SIZE,
} from './private-threads-limits.js'
import { closeOpenCalls, folderChangeOf, jsonWithoutImages, messageSections, textPieces, toolCallRows, toolName, toolPart, waitsForPerson, withFolderChange } from './private-threads-messages.js'
import type {
  PrivateActivity,
  PrivateEditPage,
  PrivateMessagePage,
  PrivateMessagePieces,
  PrivateMessageSearch,
  PrivatePageRequest,
  PrivatePartSlice,
  PrivateShortened,
  PrivateThread,
  PrivateThreadOwner,
  PrivateToolCall,
  PrivateUIMessage,
} from './private-threads-protocol.js'
import { messagePieces, partSlice, shortenMessage } from './private-threads-pieces.js'
import { dropSearch, inTransaction, openPrivateThreadsDatabase, searchTable } from './private-threads-schema.js'

/** A saved message and its place in the thread, which never changes. */
export type StoredMessage = { position: number; message: PrivateUIMessage }

/**
 * Private threads are stored only on this computer, in one SQLite file in the app's support folder. Messages are AI SDK
 * UI messages. Every read is a page or a range and every save writes one message, so neither depends on how long the
 * thread is.
 */
export class PrivateThreadStore {
  private readonly db: DatabaseSync

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = openPrivateThreadsDatabase(path)
  }

  // Threads

  /** Newest first. `next` continues after the last one; threads with the same time are ordered by id. */
  list(owner: PrivateThreadOwner, after?: string): { threads: PrivateThread[]; next: string | null } {
    const cursor = after === undefined ? [Number.MAX_SAFE_INTEGER, ''] as const : threadCursor(after)
    const rows = this.db.prepare(`
      SELECT * FROM threads WHERE user_id = ? AND workspace_id = ? AND (updated_at, id) < (?, ?)
      ORDER BY updated_at DESC, id DESC LIMIT ?
    `).all(owner.userId, owner.workspaceId, ...cursor, THREAD_PAGE_SIZE + 1) as ThreadRow[]
    const threads = rows.slice(0, THREAD_PAGE_SIZE).map(toThread)
    const last = threads.at(-1)
    return { threads, next: rows.length > THREAD_PAGE_SIZE && last ? `${last.updatedAt}:${last.id}` : null }
  }

  get(owner: PrivateThreadOwner, id: string): PrivateThread | null {
    const row = this.db.prepare('SELECT * FROM threads WHERE id = ? AND user_id = ? AND workspace_id = ?')
      .get(id, owner.userId, owner.workspaceId) as ThreadRow | undefined
    return row ? toThread(row) : null
  }

  /**
   * `earlier` is what was said in the cloud thread this one continues. It is saved as the thread's summary, which the
   * agent reads as notes before the messages here and which later summaries fold in.
   */
  create(thread: PrivateThread, earlier?: string): PrivateThread {
    this.db.prepare(`INSERT INTO threads (id, user_id, workspace_id, agent_id, title, folder, model, continues, summary, earlier, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      thread.id, thread.userId, thread.workspaceId, thread.agentId, thread.title,
      thread.folder, thread.model, thread.continues ?? null, earlier?.trim() || null, earlier?.trim() || null, thread.createdAt, thread.updatedAt,
    )
    return thread
  }

  update(owner: PrivateThreadOwner, id: string, patch: Partial<Pick<PrivateThread, 'title' | 'model' | 'folder'>>): PrivateThread | null {
    const current = this.get(owner, id)
    if (!current) return null
    const next = { ...current, ...patch, updatedAt: Date.now() }
    this.db.prepare('UPDATE threads SET title = ?, model = ?, folder = ?, updated_at = ? WHERE id = ?')
      .run(next.title, next.model, next.folder, next.updatedAt, id)
    return next
  }

  /**
   * Takes the thread away from its owner at once, with its title, summary, plan and search. `deleteNext` then deletes the
   * rest. If the host quits first, `deleting` names the thread when it starts again.
   */
  startDelete(owner: PrivateThreadOwner, id: string): boolean {
    return inTransaction(this.db, () => {
      const found = Number(this.db.prepare(`
        UPDATE threads SET user_id = '', workspace_id = '', title = '', folder = NULL, summary = NULL, summary_through = NULL, plan = NULL, continues = NULL, earlier = NULL
        WHERE id = ? AND user_id = ? AND workspace_id = ?
      `).run(id, owner.userId, owner.workspaceId).changes) > 0
      if (found) dropSearch(this.db, id)
      return found
    })
  }

  /**
   * Deletes the next batch of a thread's messages and their activity. False once none are left. The thread's own row
   * goes with the last of them, unless `keepThread`: then `deleting` still names it, so the rest is tried again.
   */
  deleteNext(id: string, keepThread = false): boolean {
    return inTransaction(this.db, () => {
      const last = this.lastPosition(id)
      this.db.prepare('DELETE FROM messages WHERE thread_id = ? AND position > ?').run(id, last - DELETE_BATCH_SIZE)
      if (last >= DELETE_BATCH_SIZE) return true
      if (!keepThread) this.db.prepare('DELETE FROM threads WHERE id = ?').run(id)
      return false
    })
  }

  /** Threads whose deletion was cut off. No owner has an empty id. */
  deleting(): string[] {
    return (this.db.prepare("SELECT id FROM threads WHERE user_id = '' AND workspace_id = ''").all() as { id: string }[]).map(row => row.id)
  }

  summary(id: string): ThreadSummary | null {
    const row = this.db.prepare('SELECT summary, summary_through FROM threads WHERE id = ?').get(id) as
      { summary: string | null; summary_through: string | null } | undefined
    return row?.summary ? { summary: row.summary, throughMessageId: row.summary_through } : null
  }

  saveSummary(id: string, summary: ThreadSummary): void {
    this.db.prepare('UPDATE threads SET summary = ?, summary_through = ? WHERE id = ?').run(summary.summary, summary.throughMessageId, id)
  }

  /** The agent's plan. It is kept apart from the messages, because a turn reads only the newest of them. */
  plan(id: string): RunPlanItem[] {
    const row = this.db.prepare('SELECT plan FROM threads WHERE id = ?').get(id) as { plan: string | null } | undefined
    return row?.plan ? JSON.parse(row.plan) as RunPlanItem[] : []
  }

  private planProgress(id: string, running: boolean): PrivateActivity['plan'] {
    const steps = this.plan(id)
    if (steps.length === 0) return null
    return { steps, phase: running ? 'active' : waitsForPerson(this.latest(id)) ? 'waiting' : 'ended' }
  }

  savePlan(id: string, steps: readonly RunPlanItem[]): void {
    this.db.prepare('UPDATE threads SET plan = ? WHERE id = ?').run(JSON.stringify(steps), id)
  }

  // Messages

  /** Saves one message: a new one goes last, and one already saved is written only if it changed. */
  saveMessage(threadId: string, message: PrivateUIMessage): void {
    if (!message.id) throw new Error('A message needs an id.')
    const body = JSON.stringify(message)
    const fromUser = message.role === 'user' ? 1 : 0
    inTransaction(this.db, () => {
      const saved = this.position(threadId, message.id)
      const position = saved ?? this.lastPosition(threadId) + 1
      const changes = saved === null
        ? this.db.prepare('INSERT INTO messages (thread_id, position, id, body, from_user, unindexed) VALUES (?, ?, ?, ?, ?, 1)')
          .run(threadId, position, message.id, body, fromUser).changes
        : this.db.prepare('UPDATE messages SET body = ?, from_user = ?, unindexed = 1, revision = revision + 1 WHERE thread_id = ? AND position = ? AND body IS NOT ?')
          .run(body, fromUser, threadId, position, body).changes
      if (Number(changes) === 0) return
      this.saveToolCalls(threadId, position, message)
      this.db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(Date.now(), threadId)
    })
  }

  message(threadId: string, id: string): PrivateUIMessage | null {
    const position = this.position(threadId, id)
    return position === null ? null : this.range(threadId, position, position)[0]?.message ?? null
  }

  latest(threadId: string): PrivateUIMessage | null {
    const last = this.lastPosition(threadId)
    return last < 0 ? null : this.range(threadId, last, last)[0]?.message ?? null
  }

  hasMessages(threadId: string): boolean {
    return this.lastPosition(threadId) >= 0
  }

  /**
   * The latest page, or the one older than, newer than or around a message. Always oldest message first. A page around
   * a message that isn't in this thread is empty; any other page around one has at least that message. A message
   * larger than a page comes alone, as its first pieces, unless `whole` says it must be complete.
   */
  page(
    threadId: string, request: PrivatePageRequest = {},
    whole: (message: PrivateUIMessage, latest: boolean) => boolean = () => false,
  ): PrivateMessagePage {
    const limit = MESSAGE_PAGE_SIZE
    const anchorId = 'before' in request ? request.before : 'after' in request ? request.after : 'around' in request ? request.around : null
    const anchor = anchorId === null ? null : this.position(threadId, anchorId)
    if ('around' in request && anchor === null) return { messages: [], older: null, newer: null, shortened: [] }
    if (anchorId !== null && anchor === null) throw new Error('That message is no longer in this thread.')
    let first: number
    let last: number
    if (anchor === null) {
      last = this.lastPosition(threadId)
      first = this.reach(threadId, last + 1, 'older', limit, MESSAGE_PAGE_BYTES, 1)
    } else if ('before' in request) {
      last = anchor - 1
      first = this.reach(threadId, anchor, 'older', limit, MESSAGE_PAGE_BYTES, 1)
    } else if ('after' in request) {
      first = anchor + 1
      last = this.reach(threadId, anchor, 'newer', limit, MESSAGE_PAGE_BYTES, 1)
    } else {
      // The message itself, up to half a page before it, and the rest of the page after it.
      const left = MESSAGE_PAGE_BYTES - this.bytes(threadId, anchor, anchor)
      first = this.reach(threadId, anchor, 'older', Math.floor(limit / 2), left / 2, 0)
      const used = first < anchor ? this.bytes(threadId, first, anchor - 1) : 0
      last = this.reach(threadId, anchor, 'newer', limit - 1 - (anchor - first), left - used, 0)
    }
    const messages = first > last ? [] : this.range(threadId, first, last).map(row => row.message)
    const shortened: PrivateShortened[] = []
    const [only] = messages
    if (only && messages.length === 1 && this.bytes(threadId, first, last) > MESSAGE_PAGE_BYTES
      && !whole(only, last === this.lastPosition(threadId))) {
      const short = shortenMessage(only, this.revision(threadId, first))
      messages[0] = short.message
      shortened.push(short.shortened)
    }
    const older = messages.length > 0 && this.reach(threadId, first, 'older', 1, 0, 1) < first
    const newer = messages.length > 0 && last < this.lastPosition(threadId)
    return { messages, older: older ? messages[0]!.id : null, newer: newer ? messages.at(-1)!.id : null, shortened }
  }

  /** More pieces of a large message, or null if it changed or is gone since they were counted. */
  pieces(threadId: string, messageId: string, revision: number, from: { before: string } | { after: string }): PrivateMessagePieces | null {
    const message = this.atRevision(threadId, messageId, revision)
    return message && messagePieces(message, from)
  }

  /** Some of one large part of a message, or null if it changed or is gone since it was counted. */
  partSlice(threadId: string, messageId: string, revision: number, part: number, from: number): PrivatePartSlice | null {
    const message = this.atRevision(threadId, messageId, revision)
    return message && partSlice(message, part, from)
  }

  private atRevision(threadId: string, messageId: string, revision: number): PrivateUIMessage | null {
    const position = this.position(threadId, messageId)
    return position !== null && this.revision(threadId, position) === revision ? this.message(threadId, messageId) : null
  }

  private revision(threadId: string, position: number): number {
    return Number((this.db.prepare('SELECT revision FROM messages WHERE thread_id = ? AND position = ?')
      .get(threadId, position) as { revision: number }).revision)
  }

  /** The place of a message, or null. */
  position(threadId: string, id: string): number | null {
    const row = this.db.prepare('SELECT position FROM messages WHERE thread_id = ? AND id = ? ORDER BY position LIMIT 1')
      .get(threadId, id) as { position: number } | undefined
    return row ? Number(row.position) : null
  }

  lastPosition(threadId: string): number {
    const row = this.db.prepare('SELECT max(position) AS position FROM messages WHERE thread_id = ?').get(threadId) as { position: number | null }
    return row.position === null ? -1 : Number(row.position)
  }

  range(threadId: string, first: number, last: number): StoredMessage[] {
    return (this.db.prepare('SELECT position, id, body FROM messages WHERE thread_id = ? AND position BETWEEN ? AND ? ORDER BY position')
      .all(threadId, first, last) as MessageRow[]).map(toMessage)
  }

  /**
   * The newest messages that fit in `maxBytes`, but at least `minimum`: where they start, and whether that is everything
   * after `boundary`. Only sizes are read.
   */
  newestThatFit(threadId: string, boundary: number, maxBytes: number, minimum: number): { start: number; complete: boolean } {
    const last = this.lastPosition(threadId)
    const start = Math.max(boundary + 1, this.reach(threadId, last + 1, 'older', last - boundary, maxBytes, minimum))
    return { start, complete: start === boundary + 1 }
  }

  /** Messages from `first` that fit in `maxBytes`, at least one, and none from `end` on. */
  batch(threadId: string, first: number, end: number, maxBytes: number): StoredMessage[] {
    return this.range(threadId, first, this.reach(threadId, first - 1, 'newer', end - first, maxBytes, 1))
  }

  /** The person's last message before this place: the request the messages after it answer. */
  requestBefore(threadId: string, position: number): StoredMessage | null {
    // Messages an older host saved don't say who wrote them without being read. Those threads alternate, so this finds one at once.
    const row = this.db.prepare(`
      SELECT position, id, body FROM messages
      WHERE thread_id = ? AND position < ? AND coalesce(from_user, json_extract(body, '$.role') = 'user')
      ORDER BY position DESC LIMIT 1
    `).get(threadId, position) as MessageRow | undefined
    return row ? toMessage(row) : null
  }

  /** How far a page reaches from `from` (not included), stopping at `limit` messages or `maxBytes`, but never before `minimum`. */
  private reach(threadId: string, from: number, direction: 'older' | 'newer', limit: number, maxBytes: number, minimum: number): number {
    const rows = this.db.prepare(direction === 'older'
      ? 'SELECT position, octet_length(body) AS bytes FROM messages WHERE thread_id = ? AND position < ? ORDER BY position DESC LIMIT ?'
      : 'SELECT position, octet_length(body) AS bytes FROM messages WHERE thread_id = ? AND position > ? ORDER BY position LIMIT ?',
    ).iterate(threadId, from, Math.max(0, limit)) as Iterable<{ position: number; bytes: number }>
    let reached = from
    let bytes = 0
    let count = 0
    for (const row of rows) {
      bytes += Number(row.bytes)
      if (count >= minimum && bytes > maxBytes) break
      count++
      reached = Number(row.position)
    }
    return reached
  }

  private bytes(threadId: string, first: number, last: number): number {
    return Number((this.db.prepare('SELECT sum(octet_length(body)) AS bytes FROM messages WHERE thread_id = ? AND position BETWEEN ? AND ?')
      .get(threadId, first, last) as { bytes: number | null }).bytes ?? 0)
  }

  // Turns

  /** The places of the exchange a message belongs to: the person's message and every reply to it. */
  private turnOf(threadId: string, messageId: string): { request: number | null; first: number; last: number } {
    const position = this.position(threadId, messageId)
    if (position === null) throw new Error('That message is no longer in this thread.')
    // Messages an older host saved don't say who wrote them without being read.
    const next = this.db.prepare(`
      SELECT min(position) AS position FROM messages
      WHERE thread_id = ? AND position > ? AND coalesce(from_user, json_extract(body, '$.role') = 'user')
    `).get(threadId, position) as { position: number | null }
    const request = this.requestBefore(threadId, position + 1)?.position ?? null
    return {
      request,
      first: request ?? this.reach(threadId, position, 'older', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 0),
      last: next.position === null ? this.lastPosition(threadId) : Number(next.position) - 1,
    }
  }

  /**
   * Deletes one exchange, with its activity and search text, or only its replies with `keepRequest`. A summary that
   * covers any of it is dropped, so nothing deleted is sent to a model again. A folder change after the exchange moves
   * to the message before it.
   */
  deleteTurn(threadId: string, messageId: string, keepRequest = false): string[] {
    return inTransaction(this.db, () => {
      const turn = this.turnOf(threadId, messageId)
      const first = keepRequest && turn.request !== null ? turn.request + 1 : turn.first
      const rows = this.range(threadId, turn.first, turn.last)
      const deleted = rows.filter(row => row.position >= first)
      if (deleted.length === 0) return []

      const changes = rows.flatMap(row => folderChangeOf(row.message) ?? [])
      const beforeAt = this.reach(threadId, turn.first, 'older', 1, 0, 1)
      const before = beforeAt < turn.first ? this.range(threadId, beforeAt, beforeAt)[0]?.message : undefined
      if (before && changes.length) {
        this.writeBody(threadId, beforeAt, withFolderChange(before, {
          from: (folderChangeOf(before) ?? changes[0]!).from, to: changes.at(-1)!.to,
        }))
      }
      const kept = rows.find(row => row.position < first && folderChangeOf(row.message))
      if (kept) this.writeBody(threadId, kept.position, withFolderChange(kept.message, null))

      const covered = this.summary(threadId)?.throughMessageId
      const through = covered ? this.position(threadId, covered) : null
      if (through !== null && through >= first) {
        this.db.prepare('UPDATE threads SET summary = earlier, summary_through = NULL WHERE id = ?').run(threadId)
      }
      // The plan belongs to the newest work.
      if (turn.last === this.lastPosition(threadId)) this.db.prepare('UPDATE threads SET plan = NULL WHERE id = ?').run(threadId)
      const table = searchTable(this.db, threadId)
      if (table) this.db.prepare(`DELETE FROM ${table} WHERE rowid >= ? AND rowid < ?`).run(pieceRow(first, 0), pieceRow(turn.last + 1, 0))
      this.db.prepare('DELETE FROM tool_calls WHERE thread_id = ? AND position BETWEEN ? AND ?').run(threadId, first, turn.last)
      this.db.prepare('DELETE FROM messages WHERE thread_id = ? AND position BETWEEN ? AND ?').run(threadId, first, turn.last)
      this.db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(Date.now(), threadId)
      return deleted.map(row => row.message.id)
    })
  }

  /** A new thread with a copy of `source` up to and including a message, in the folder the thread had there. */
  branch(source: PrivateThread, messageId: string, branch: { id: string; title: string; now: number }): PrivateThread {
    return inTransaction(this.db, () => {
      const position = this.position(source.id, messageId)
      if (position === null) throw new Error('That message is no longer in this thread.')
      const change = this.db.prepare(`
        SELECT json_extract(body, '$.metadata.folderChange.from') AS folder FROM messages
        WHERE thread_id = ? AND position >= ? AND json_type(body, '$.metadata.folderChange') = 'object' ORDER BY position LIMIT 1
      `).get(source.id, position) as { folder: string | null } | undefined
      const { earlier } = this.db.prepare('SELECT earlier FROM threads WHERE id = ?').get(source.id) as { earlier: string | null }
      const thread = this.create({
        ...source, id: branch.id, title: branch.title, folder: change ? change.folder : source.folder,
        createdAt: branch.now, updatedAt: branch.now,
      }, earlier ?? undefined)
      // `unindexed = 2`: activity and search are made when they are first needed.
      this.db.prepare(`
        INSERT INTO messages (thread_id, position, id, body, from_user, unindexed)
        SELECT ?, position, id, body, from_user, 2 FROM messages WHERE thread_id = ? AND position <= ?
      `).run(branch.id, source.id, position)
      const last = this.message(branch.id, messageId)!
      this.writeBody(branch.id, position, closeOpenCalls(withFolderChange(last, null)), 2)
      const summary = this.summary(source.id)
      const through = summary?.throughMessageId ? this.position(source.id, summary.throughMessageId) : null
      if (summary && through !== null && through <= position) this.saveSummary(branch.id, summary)
      return thread
    })
  }

  /** Says after the newest message that the folder changed. Changing it again before the next message updates that. */
  changeFolder(owner: PrivateThreadOwner, id: string, folder: string | null): PrivateThread | null {
    return inTransaction(this.db, () => {
      const thread = this.get(owner, id)
      if (!thread || thread.folder === folder) return thread
      const position = this.lastPosition(id)
      const latest = this.latest(id)
      if (latest) {
        const from = folderChangeOf(latest)
        this.writeBody(id, position, withFolderChange(latest, { from: from ? from.from : thread.folder, to: folder }))
      }
      return this.update(owner, id, { folder })
    })
  }

  /** Whether the person ever changed the folder after a message. */
  folderChanged(threadId: string): boolean {
    return this.db.prepare("SELECT 1 FROM messages WHERE thread_id = ? AND json_type(body, '$.metadata.folderChange') = 'object' LIMIT 1")
      .get(threadId) !== undefined
  }

  /** Rewrites one saved message inside a transaction. Its text and calls are the same, so only `unindexed` 2 indexes them. */
  private writeBody(threadId: string, position: number, message: PrivateUIMessage, unindexed?: 2): void {
    this.db.prepare('UPDATE messages SET body = ?, revision = revision + 1, unindexed = coalesce(?, unindexed) WHERE thread_id = ? AND position = ?')
      .run(JSON.stringify(message), unindexed ?? null, threadId, position)
  }

  // Activity

  /** The newest tool calls, or those before a cursor, oldest first. Totals cover the whole thread. */
  activity(threadId: string, before?: string, running = false): PrivateActivity {
    this.indexToolCalls(threadId)
    const [position, part] = before === undefined ? [Number.MAX_SAFE_INTEGER, 0] : pairCursor(before)
    const rows = this.db.prepare(`
      SELECT position, part FROM tool_calls WHERE thread_id = ? AND (position, part) < (?, ?)
      ORDER BY position DESC, part DESC LIMIT ?
    `).all(threadId, position, part, TOOL_CALL_PAGE_SIZE + 1) as { position: number; part: number }[]
    const last = this.lastPosition(threadId)
    const calls: PrivateToolCall[] = []
    let open: StoredMessage | undefined
    let bytes = 0
    let taken = 0
    for (const row of rows.slice(0, TOOL_CALL_PAGE_SIZE)) {
      if (open?.position !== Number(row.position)) open = this.range(threadId, Number(row.position), Number(row.position))[0]
      const call = toolPart(open?.message.parts[Number(row.part)])
      if (open && call) {
        const json = jsonWithoutImages({
          messageId: open.message.id, toolCallId: call.toolCallId, name: toolName(call),
          // An older host could leave a call waiting after a newer message passed it by.
          state: call.state === 'approval-requested' && open.position !== last ? 'output-denied' : call.state,
          input: call.input, output: call.output,
        })
        const size = Buffer.byteLength(json)
        if (calls.length > 0 && bytes + size > MESSAGE_PAGE_BYTES) break
        bytes += size
        calls.unshift(JSON.parse(json) as PrivateToolCall)
      }
      taken++
    }
    const oldest = rows[taken - 1]
    const totals = this.db.prepare('SELECT calls, files, added, removed FROM activity WHERE thread_id = ?').get(threadId) as
      { calls: number; files: number; added: number; removed: number } | undefined
    return {
      plan: this.planProgress(threadId, running),
      totals: {
        calls: Number(totals?.calls ?? 0), files: Number(totals?.files ?? 0),
        added: Number(totals?.added ?? 0), removed: Number(totals?.removed ?? 0),
      },
      calls,
      older: oldest && taken < rows.length ? `${oldest.position}:${oldest.part}` : null,
    }
  }

  /** The files the thread changed, with the lines each gained and lost, in the order they were first changed. */
  edits(threadId: string, after?: string): PrivateEditPage {
    this.indexToolCalls(threadId)
    const rows = this.db.prepare('SELECT id, path, added, removed FROM edits WHERE thread_id = ? AND id > ? ORDER BY id LIMIT ?')
      .all(threadId, after === undefined ? 0 : numberCursor(after), EDIT_PAGE_SIZE + 1) as { id: number; path: string; added: number; removed: number }[]
    const page = rows.slice(0, EDIT_PAGE_SIZE)
    return {
      edits: page.map(row => ({ path: row.path, added: Number(row.added), removed: Number(row.removed) })),
      next: rows.length > EDIT_PAGE_SIZE ? String(page.at(-1)!.id) : null,
    }
  }

  private saveToolCalls(threadId: string, position: number, message: PrivateUIMessage): void {
    this.db.prepare('DELETE FROM tool_calls WHERE thread_id = ? AND position = ?').run(threadId, position)
    const insert = this.db.prepare('INSERT INTO tool_calls (thread_id, position, part, path, added, removed) VALUES (?, ?, ?, ?, ?, ?)')
    for (const call of toolCallRows(message)) insert.run(threadId, position, call.part, call.path, call.added, call.removed)
  }

  /** Once per thread, for the messages an older host saved (2,000 at most, its limit); new messages save theirs. */
  private indexToolCalls(threadId: string): void {
    for (;;) {
      const rows = this.db.prepare(`
        SELECT position, id, body FROM messages WHERE thread_id = ? AND unindexed > 0 AND unindexed = 2 ORDER BY position LIMIT ?
      `).all(threadId, INDEX_BATCH_SIZE) as MessageRow[]
      if (rows.length === 0) return
      inTransaction(this.db, () => {
        for (const row of rows) {
          const { position, message } = toMessage(row)
          this.saveToolCalls(threadId, position, message)
          this.db.prepare('UPDATE messages SET from_user = ?, unindexed = 1 WHERE thread_id = ? AND position = ?')
            .run(message.role === 'user' ? 1 : 0, threadId, position)
        }
      })
    }
  }

  // Search and reading back

  /**
   * Whether the thread's text is kept ready to search: once something has been summarized, or searched before. Shorter
   * threads are sent to the model whole, so they don't need it.
   */
  keepsSearch(threadId: string): boolean {
    return this.summary(threadId) !== null || searchTable(this.db, threadId) !== null
  }

  /**
   * Adds the next batch of unindexed messages to search, newest first, so whatever is indexed so far answers a search
   * for the newest results. False when everything is indexed, or the thread is being deleted.
   */
  indexNextText(threadId: string): boolean {
    if (!this.db.prepare("SELECT 1 FROM threads WHERE id = ? AND user_id <> ''").get(threadId)) return false
    const waiting = this.db.prepare(`
      SELECT position, unindexed, octet_length(body) AS bytes FROM messages WHERE thread_id = ? AND unindexed > 0
      ORDER BY position DESC LIMIT ?
    `).all(threadId, INDEX_BATCH_SIZE + 1) as { position: number; unindexed: number; bytes: number }[]
    let bytes = 0
    const batch = waiting.slice(0, INDEX_BATCH_SIZE).filter((row, index) => {
      bytes += Number(row.bytes)
      return index === 0 || bytes <= INDEX_BATCH_BYTES
    })
    if (batch.length === 0) return false
    const one = this.db.prepare('SELECT position, id, body FROM messages WHERE thread_id = ? AND position = ?')
    inTransaction(this.db, () => {
      const table = searchTable(this.db, threadId, true)
      const remove = this.db.prepare(`DELETE FROM ${table} WHERE rowid BETWEEN ? AND ?`)
      const insert = this.db.prepare(`INSERT INTO ${table} (rowid, said, done) VALUES (?, ?, ?)`)
      const indexed = this.db.prepare('UPDATE messages SET from_user = ?, unindexed = 0 WHERE thread_id = ? AND position = ?')
      for (const row of batch) {
        const { position, message } = toMessage(one.get(threadId, row.position) as MessageRow)
        if (Number(row.unindexed) === 2) this.saveToolCalls(threadId, position, message)
        remove.run(pieceRow(position, 0), pieceRow(position, PIECES_PER_MESSAGE - 1))
        let piece = 0
        for (const { said, text } of messageSections(message)) {
          for (const part of textPieces(text)) insert.run(pieceRow(position, piece++), said ? part : '', said ? '' : part)
        }
        indexed.run(message.role === 'user' ? 1 : 0, threadId, position)
      }
    })
    return batch.length < waiting.length
  }

  /**
   * What the person and the agent said that contains every word, newest first, one result for each message. Only
   * messages after the newest unindexed one are searched, so a page never skips a result. When older ones aren't
   * indexed yet, `complete` is false and `next` continues with them.
   */
  searchMessages(threadId: string, words: string, after?: string): PrivateMessageSearch {
    const query = searchQuery(words)
    const results: PrivateMessageSearch['results'] = []
    let before = after === undefined ? Number.MAX_SAFE_INTEGER / PIECES_PER_MESSAGE : pairCursor(after)[0]
    if (!query) return { results, next: null, complete: true }
    const { position: waiting } = this.db.prepare('SELECT max(position) AS position FROM messages WHERE thread_id = ? AND unindexed > 0')
      .get(threadId) as { position: number | null }
    const floor = waiting === null ? 0 : Number(waiting) + 1
    const table = searchTable(this.db, threadId)
    const find = table && this.db.prepare(`
      SELECT rowid AS piece_row, said AS text FROM ${table} WHERE ${table} MATCH ? AND rowid < ? AND rowid >= ? ORDER BY rowid DESC LIMIT 1
    `)
    // One more than a page, to know whether another page follows.
    while (find && results.length <= MESSAGE_SEARCH_RESULTS) {
      const row = find.get(`said : (${query.match})`, pieceRow(Math.floor(before), 0), pieceRow(floor, 0)) as PieceRow | undefined
      if (!row) break
      const { position, number, from } = this.toPiece(threadId, row)
      const { id } = this.db.prepare('SELECT id FROM messages WHERE thread_id = ? AND position = ?').get(threadId, position) as { id: string }
      results.push({ messageId: id, number, from, excerpt: excerpt(row.text, query.terms) })
      before = position
    }
    if (results.length > MESSAGE_SEARCH_RESULTS) {
      results.pop()
      return { results, next: `${results.at(-1)!.number - 1}:0`, complete: floor === 0 }
    }
    return { results, next: floor === 0 ? null : `${Math.min(Math.floor(before), floor)}:0`, complete: floor === 0 }
  }

  /** Pieces of this thread's messages that contain every word, in thread order. Index the thread first. */
  search(threadId: string, words: string, options: { oldestFirst?: boolean; after?: string } = {}): RecallSearch {
    const query = searchQuery(words)
    const table = searchTable(this.db, threadId)
    const { oldestFirst = false } = options
    const after = options.after === undefined ? BigInt(oldestFirst ? -1 : Number.MAX_SAFE_INTEGER) : pieceRow(...pairCursor(options.after))
    if (!table || !query) return { results: [], next: null }
    const rows = this.db.prepare(`
      SELECT rowid AS piece_row, said || done AS text FROM ${table} WHERE ${table} MATCH ? AND rowid ${oldestFirst ? '>' : '<'} ?
      ORDER BY rowid ${oldestFirst ? 'ASC' : 'DESC'} LIMIT ?
    `).all(query.match, after, RECALL_SEARCH_RESULTS + 1) as PieceRow[]
    const results = rows.slice(0, RECALL_SEARCH_RESULTS).map((row) => {
      const { at, number, from } = this.toPiece(threadId, row)
      return { at, number, from, text: excerpt(row.text, query.terms) }
    })
    return { results, next: rows.length > RECALL_SEARCH_RESULTS ? results.at(-1)!.at : null }
  }

  /** Reads this thread's messages in order from a place, or from the first message. Index the thread first. */
  read(threadId: string, from = '0:0'): RecallPage {
    const start = pieceRow(...pairCursor(from))
    const table = searchTable(this.db, threadId)
    if (!table) return { messages: [], next: null, previous: null }
    const forward = this.db.prepare(`SELECT rowid AS piece_row, said || done AS text FROM ${table} WHERE rowid >= ? ORDER BY rowid LIMIT ?`)
      .all(start, RECALL_PAGE_PIECES + 1) as PieceRow[]
    const backward = this.db.prepare(`SELECT rowid AS piece_row, said || done AS text FROM ${table} WHERE rowid < ? ORDER BY rowid DESC LIMIT ?`)
      .all(start, RECALL_PAGE_PIECES + 1) as PieceRow[]
    const shown = forward.slice(0, piecesThatFit(forward))
    const following = forward[shown.length]
    const previous = backward[piecesThatFit(backward) - 1]
    return {
      messages: shown.map((row) => {
        const { at, number, from } = this.toPiece(threadId, row)
        return { at, number, from, text: row.text }
      }),
      next: following ? pieceCursor(following) : null,
      previous: previous ? pieceCursor(previous) : null,
    }
  }

  private toPiece(threadId: string, row: PieceRow): Omit<RecallPiece, 'text'> & { position: number } {
    const position = Math.floor(Number(row.piece_row) / PIECES_PER_MESSAGE)
    const { from_user: fromUser } = this.db.prepare('SELECT from_user FROM messages WHERE thread_id = ? AND position = ?')
      .get(threadId, position) as { from_user: number | null }
    return { position, at: pieceCursor(row), number: position + 1, from: Number(fromUser) === 1 ? 'person' : 'agent' }
  }

  close(): void {
    this.db.close()
  }
}

/** One piece of an original message. `at` is where to read from; `number` counts messages from 1. */
export type RecallPiece = { at: string; number: number; from: 'person' | 'agent'; text: string }
export type RecallSearch = { results: RecallPiece[]; next: string | null }
export type RecallPage = { messages: RecallPiece[]; next: string | null; previous: string | null }

type ThreadRow = {
  id: string
  user_id: string
  workspace_id: string
  agent_id: string
  title: string
  folder: string | null
  model: string | null; continues: string | null
  created_at: number
  updated_at: number
}
type MessageRow = { position: number; id: string; body: string }
type PieceRow = { piece_row: number; text: string }

/** A piece's row in its thread's search table: its message's place, then its own. That leaves room for a 4 GB message. */
const PIECES_PER_MESSAGE = 2 ** 20
/** FTS5 only seeks to a row number given as an integer, and JavaScript numbers are sent as decimals. */
const pieceRow = (position: number, piece: number) => BigInt(position) * BigInt(PIECES_PER_MESSAGE) + BigInt(piece)
const pieceCursor = ({ piece_row: row }: PieceRow) => `${Math.floor(Number(row) / PIECES_PER_MESSAGE)}:${Number(row) % PIECES_PER_MESSAGE}`

function toThread(row: ThreadRow): PrivateThread {
  return {
    id: row.id,
    userId: row.user_id,
    workspaceId: row.workspace_id,
    agentId: row.agent_id,
    title: row.title,
    folder: row.folder,
    model: row.model,
    continues: row.continues ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  }
}

/** The `id` column is the message's id; a body saved by an older host may have none (private-threads-schema.ts). */
function toMessage(row: MessageRow): StoredMessage {
  return { position: Number(row.position), message: { ...JSON.parse(row.body) as PrivateUIMessage, id: row.id } }
}

function piecesThatFit(rows: PieceRow[]): number {
  let characters = 0
  let count = 0
  for (const row of rows.slice(0, RECALL_PAGE_PIECES)) {
    characters += row.text.length
    if (count > 0 && characters > RECALL_RESULT_CHARACTERS) break
    count++
  }
  return count
}

/** Whole words in any order, ignoring case. Punctuation inside a word makes it a phrase. Quoted, so words can't change the query. */
function searchQuery(words: string): { match: string; terms: string[] } | null {
  const terms = words.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).slice(0, 20)
  return terms.length ? { match: terms.map(word => `"${word.replaceAll('"', '""')}"`).join(' '), terms } : null
}

/** The text around the first place one of the words appears. */
function excerpt(text: string, terms: readonly string[]): string {
  const lower = text.toLowerCase()
  const places = terms.map(term => lower.indexOf(term.toLowerCase())).filter(index => index >= 0)
  const found = places.length ? Math.min(...places) : 0
  const start = Math.max(0, found - RECALL_EXCERPT_CHARACTERS / 3)
  const end = start + RECALL_EXCERPT_CHARACTERS
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

const invalidCursor = () => new Error('That place is no longer valid. Start again from the first page.')

function numberCursor(value: string): number {
  if (!/^\d{1,15}$/.test(value)) throw invalidCursor()
  return Number(value)
}

function pairCursor(value: string): [number, number] {
  const match = /^(\d{1,15}):(\d{1,15})$/.exec(value)
  if (!match || Number(match[1]) > 2 ** 32 || Number(match[2]) >= 2 ** 20) throw invalidCursor()
  return [Number(match[1]), Number(match[2])]
}

function threadCursor(value: string): [number, string] {
  const match = /^(\d{1,15}):(.{1,200})$/.exec(value)
  if (!match) throw invalidCursor()
  return [Number(match[1]), match[2]!]
}
