import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { app } from 'electron'
import { LOCAL_IMPORT_PREFIX, type Input, type LocalChatSummary, type Results } from '@overlay/desktop-bridge'
import { IMPORTED_CHAT_SOURCE_NAMES, importedChatInstructions, importedChatTranscript } from '@overlay/desktop-bridge/imported-chats'
import { emitDesktopEvent } from './desktop-events'
import { findLocalChats, readLocalChat, type FoundChat } from './local-chats-reader'
import { LocalChatsStore, type Owner, type SavedChat } from './local-chats-store'

/**
 * Importing Codex and Claude Code chats on this computer (internal/develop/chat-import.md). The page names chats by id;
 * this process finds the files, keeps the copies, and hands a chat's words to a thread that continues it.
 */
const PAGE_MESSAGES = 200
const PAGE_CHARACTERS = 1_000_000

/** Where these apps keep their chats. Unpackaged builds may point QA at a fixture folder. */
function chatsHome(): string {
  const override = app.isPackaged ? undefined : process.env.OVERLAY_DESKTOP_DEV_SETUP_HOME?.trim()
  return override || homedir()
}

function shortFolder(path: string | null): string | null {
  const home = homedir()
  return path === home ? '~' : path?.startsWith(home + sep) ? `~${path.slice(home.length)}` : path
}

const idOf = (chat: Pick<FoundChat, 'source' | 'sourceId'>) => `${chat.source}:${chat.sourceId}`

function summary(chat: SavedChat): LocalChatSummary {
  const { cwd, ...rest } = chat
  return { ...rest, folder: shortFolder(cwd) }
}

class LocalChatsService {
  private saved: LocalChatsStore | null = null
  private found = new Map<string, FoundChat>()

  private store(): LocalChatsStore {
    this.saved ??= new LocalChatsStore(join(app.getPath('userData'), 'imported-chats'))
    return this.saved
  }

  private changed(owner: Owner): void {
    emitDesktopEvent('localChats.changed', { userId: owner.userId, workspaceId: owner.workspaceId })
  }

  private async find(): Promise<void> {
    this.found = new Map((await findLocalChats(chatsHome())).map(chat => [idOf(chat), chat]))
  }

  async scan({ owner }: Input<'localChats.scan'>): Promise<Results['localChats.scan']> {
    await this.find()
    const saved = new Map(this.store().all(owner).filter(chat => chat.listed).map(chat => [chat.id, chat]))
    return {
      chats: [...this.found.values()].map(chat => {
        const copy = saved.get(idOf(chat))
        return {
          id: idOf(chat), source: chat.source, title: chat.title, folder: shortFolder(chat.cwd),
          createdAt: chat.createdAt, updatedAt: chat.updatedAt,
          imported: Boolean(copy), changed: Boolean(copy && chat.updatedAt > copy.updatedAt)
        }
      })
    }
  }

  async import({ owner, ids }: Input<'localChats.import'>): Promise<Results['localChats.import']> {
    if (ids.some(id => !this.found.has(id))) await this.find()
    let imported = 0, failed = 0
    for (const id of ids) {
      const found = this.found.get(id)
      const chat = found ? await readLocalChat(found).catch(() => null) : null
      if (!found || !chat) { failed++; continue }
      this.store().save(owner, {
        id, source: found.source, title: chat.title, cwd: found.cwd, createdAt: chat.createdAt, updatedAt: chat.updatedAt,
        messageCount: chat.messages.length, listed: true
      }, chat.messages)
      imported++
    }
    if (imported) this.changed(owner)
    return { imported, failed }
  }

  list({ owner }: Input<'localChats.list'>): Results['localChats.list'] {
    return { chats: this.store().all(owner).filter(chat => chat.listed).sort((a, b) => b.updatedAt - a.updatedAt).map(summary) }
  }

  async get({ owner, id, from = 0 }: Input<'localChats.get'>): Promise<Results['localChats.get']> {
    const chat = this.store().find(owner, id)
    if (!chat) return null
    const all = await this.store().messages(owner, id)
    let end = from
    for (let size = 0; end < all.length && end - from < PAGE_MESSAGES; end++) {
      size += all[end]!.text.length
      if (size > PAGE_CHARACTERS && end > from) break
    }
    return { chat: summary(chat), messages: all.slice(from, end), next: end < all.length ? end : null }
  }

  async keep({ owner, id, source, title, createdAt, updatedAt, messageCount, from, messages }: Input<'localChats.keep'>): Promise<void> {
    await this.store().keep(owner, { id, source, title, createdAt, updatedAt, messageCount }, from, messages)
  }

  async search({ owner, words }: Input<'localChats.search'>): Promise<Results['localChats.search']> {
    const wanted = words.toLowerCase().split(/\s+/)
    const ids: string[] = []
    for (const chat of this.store().all(owner).filter(entry => entry.listed).sort((a, b) => b.updatedAt - a.updatedAt)) {
      const heading = `${chat.title} ${chat.cwd ?? ''}`.toLowerCase()
      const missing = wanted.filter(word => !heading.includes(word))
      if (missing.length) {
        const text = (await this.store().messages(owner, chat.id)).map(message => message.text).join('\n').toLowerCase()
        if (!missing.every(word => text.includes(word))) continue
      }
      ids.push(chat.id)
    }
    return { ids }
  }

  /** `continued` names what the person's threads here started from; a chat one of them needs is kept for it. */
  async remove({ owner, ids }: Input<'localChats.remove'>, continued: () => Promise<Set<string>>): Promise<void> {
    const threads = await continued()
    this.store().remove(owner, new Set(ids), new Set(ids.filter(id => threads.has(LOCAL_IMPORT_PREFIX + id))))
    this.changed(owner)
  }

  /** After a thread is deleted: chats kept only for it go too. */
  async forgetUnused(owner: Owner, continued: () => Promise<Set<string>>): Promise<void> {
    const kept = this.store().all(owner).filter(chat => !chat.listed)
    if (!kept.length) return
    const threads = await continued()
    const unused = kept.filter(chat => !threads.has(LOCAL_IMPORT_PREFIX + chat.id)).map(chat => chat.id)
    if (unused.length) this.store().remove(owner, new Set(unused), new Set())
  }

  /** The chat's folder, if it is still there. */
  folder({ owner, id }: Input<'localChats.useFolder'>): string | null {
    const cwd = this.store().find(owner, id)?.cwd
    return cwd && existsSync(cwd) ? cwd : null
  }

  /** What the agent that continues this chat reads first. */
  async earlier(owner: Owner, id: string): Promise<{ title: string; text: string }> {
    const chat = this.store().find(owner, id)
    if (!chat) throw new Error('This chat is no longer on this computer. Nothing was changed.')
    const text = importedChatTranscript(await this.store().messages(owner, id))
    return { title: chat.title, text: importedChatInstructions({ title: chat.title, app: IMPORTED_CHAT_SOURCE_NAMES[chat.source], text }) }
  }
}

export const localChatsService = new LocalChatsService()
