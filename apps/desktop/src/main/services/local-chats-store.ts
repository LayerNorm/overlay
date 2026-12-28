import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LocalChatMessage } from '@overlay/desktop-bridge'
import type { ImportedChatSource } from '@overlay/desktop-bridge/imported-chats'

/**
 * Coding chats imported on this computer: one file for each chat and a list of them, for each person and workspace, in
 * the app's data folder. Nothing here is uploaded. A chat from an export file is here only as the start of a thread.
 */
export type SavedChat = {
  id: string
  source: ImportedChatSource
  title: string
  /** The full path. The page is only shown a short one. */
  cwd: string | null
  createdAt: number
  updatedAt: number
  messageCount: number
  /** False once removed from Imported and kept only as the start of a thread that continued it. */
  listed: boolean
}
export type Owner = { userId: string; workspaceId: string }

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 40)

export class LocalChatsStore {
  constructor(private readonly root: string) {}

  private folder(owner: Owner): string {
    return join(this.root, hash(`${owner.workspaceId}\0${owner.userId}`))
  }

  private chatPath(owner: Owner, id: string): string {
    return join(this.folder(owner), `${hash(id)}.json`)
  }

  all(owner: Owner): SavedChat[] {
    try {
      const value = JSON.parse(readFileSync(join(this.folder(owner), 'chats.json'), 'utf8')) as unknown
      return Array.isArray(value) ? value as SavedChat[] : []
    } catch {
      return []
    }
  }

  find(owner: Owner, id: string): SavedChat | null {
    return this.all(owner).find(chat => chat.id === id) ?? null
  }

  private write(owner: Owner, path: string, value: unknown): void {
    mkdirSync(this.folder(owner), { recursive: true, mode: 0o700 })
    // Written beside and swapped in, so quitting halfway can't leave half a file.
    writeFileSync(`${path}.new`, JSON.stringify(value), { mode: 0o600 })
    renameSync(`${path}.new`, path)
  }

  private writeAll(owner: Owner, chats: SavedChat[]): void {
    this.write(owner, join(this.folder(owner), 'chats.json'), chats)
  }

  save(owner: Owner, chat: SavedChat, messages: LocalChatMessage[]): void {
    this.write(owner, this.chatPath(owner, chat.id), messages)
    this.writeAll(owner, [chat, ...this.all(owner).filter(saved => saved.id !== chat.id)])
  }

  /**
   * Adds the next part of a chat kept only for a thread. One that is already whole never changes, so a second try that
   * stops partway can't shorten what a thread has; an unfinished one starts again with the first part.
   */
  async keep(owner: Owner, { messageCount, ...chat }: Omit<SavedChat, 'cwd' | 'listed'>, from: number, messages: LocalChatMessage[]): Promise<void> {
    if (this.find(owner, chat.id)?.messageCount === messageCount) return
    const before = from === 0 ? [] : await this.messages(owner, chat.id)
    if (before.length !== from) throw new Error('Part of this chat is missing. Try again.')
    const all = [...before, ...messages]
    this.save(owner, { ...chat, cwd: null, messageCount: all.length, listed: false }, all)
  }

  async messages(owner: Owner, id: string): Promise<LocalChatMessage[]> {
    try {
      const value = JSON.parse(await readFile(this.chatPath(owner, id), 'utf8')) as unknown
      return Array.isArray(value) ? value as LocalChatMessage[] : []
    } catch {
      return []
    }
  }

  /** Deletes chats, except those a thread continues: these only leave the list. */
  remove(owner: Owner, ids: ReadonlySet<string>, keep: ReadonlySet<string>): void {
    const left: SavedChat[] = []
    const gone: string[] = []
    for (const chat of this.all(owner)) {
      if (!ids.has(chat.id)) left.push(chat)
      else if (keep.has(chat.id)) left.push({ ...chat, listed: false })
      else gone.push(chat.id)
    }
    this.writeAll(owner, left)
    for (const id of gone) rmSync(this.chatPath(owner, id), { force: true })
  }
}
