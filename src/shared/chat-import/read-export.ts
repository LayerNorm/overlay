import {
  importedChatSummary, type ExportFileSource, type ImportedChat, type ImportedChatSummary,
} from '@overlay/desktop-bridge/imported-chats'
import { isChatGptChat, readChatGptChat } from './chatgpt'
import { isClaudeChat, readClaudeChat } from './claude'
import { GEMINI_HTML_MARK, geminiChats, isGeminiEntry, readGeminiEntry, readGeminiHtmlEntry } from './gemini'
import { CutShortError, jsonListItems, NotAListError, sections } from './streams'
import { DamagedZipError, isZip, readZip } from './zip'

/**
 * Reads an export file on the person's device. It is read twice: once to list the chats, keeping only titles and dates,
 * and once more to read the ones they chose. That keeps a several-gigabyte file out of memory.
 */
export type ExportScan = {
  source: ExportFileSource
  /** Newest first. */
  chats: ImportedChatSummary[]
  /** Records that weren't understood and were left out. */
  skipped: number
  /** Google's file doesn't always say which messages belong together. */
  groupedByDay: boolean
}

export const NOT_AN_EXPORT = 'That isn’t an export from ChatGPT, Claude or Gemini. Choose the .zip they sent you.'
export const DAMAGED_EXPORT = 'This file is damaged or didn’t finish downloading. Download it again, then add it here.'
/** Shown when the reader itself fails, which the person can't fix by choosing another file. */
export const READ_FAILED = 'Couldn’t read this file. Try again.'
export const EMPTY_EXPORT = 'There are no chats in this export.'

/** Its message is written for the person. */
export class ExportReadError extends Error {}

type Part = { name: string; size: number; stream(): Promise<ReadableStream<Uint8Array>> }
type Found = { source: ExportFileSource; chat: ImportedChat | null; groupedByDay?: boolean }

const CHATS_JSON = /(?:^|\/)conversations[^/]*\.json$/i
const GEMINI_FILE = /gemini[^/]*\/[^/]*\.(?:json|html)$/i

async function exportParts(file: File, nested = false): Promise<Part[]> {
  if (!await isZip(file)) {
    if (nested || !/\.(json|html?)$/i.test(file.name)) throw new ExportReadError(NOT_AN_EXPORT)
    return [{ name: file.name, size: file.size, stream: async () => file.stream() }]
  }
  const entries = await readZip(file)
  const chats = entries.filter(entry => CHATS_JSON.test(entry.name))
  if (chats.length) return chats
  const gemini = entries.filter(entry => GEMINI_FILE.test(entry.name))
  if (gemini.length) return gemini
  // Some exports put the chats in a second .zip inside the first.
  const inner = nested ? [] : entries.filter(entry => /conversation[^/]*\.zip$/i.test(entry.name))
  const parts: Part[] = []
  for (const entry of inner) {
    const blob = await new Response(await entry.stream()).blob()
    parts.push(...await exportParts(new File([blob], entry.name), true))
  }
  if (!parts.length) throw new ExportReadError(NOT_AN_EXPORT)
  return parts
}

function sourceOf(item: unknown): ExportFileSource | null {
  return isChatGptChat(item) ? 'chatgpt' : isClaudeChat(item) ? 'claude' : isGeminiEntry(item) ? 'gemini' : null
}

async function* found(file: File, onProgress?: (share: number) => void): AsyncGenerator<Found> {
  const parts = await exportParts(file)
  const total = parts.reduce((sum, part) => sum + part.size, 0) || 1
  let read = 0
  const counted = async (part: Part) => (await part.stream()).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      read += chunk.byteLength
      onProgress?.(Math.min(1, read / total))
      controller.enqueue(chunk)
    },
  }))
  const entries: Parameters<typeof geminiChats>[0][number][] = []
  for (const part of parts) {
    if (/\.html?$/i.test(part.name)) {
      for await (const section of sections(await counted(part), GEMINI_HTML_MARK)) {
        const entry = readGeminiHtmlEntry(section)
        if (entry) entries.push(entry)
        else yield { source: 'gemini', chat: null }
      }
      continue
    }
    for await (const item of jsonListItems(await counted(part))) {
      const source = sourceOf(item)
      if (source === 'chatgpt') yield { source, chat: readChatGptChat(item) }
      else if (source === 'claude') yield { source, chat: readClaudeChat(item) }
      else {
        const entry = source === 'gemini' ? readGeminiEntry(item) : null
        if (entry) entries.push(entry)
        else yield { source: 'gemini', chat: null }
      }
    }
  }
  if (entries.length) {
    const { chats, groupedByDay } = geminiChats(entries)
    for (const chat of chats) yield { source: 'gemini', chat, groupedByDay }
  }
}

function readError(error: unknown): Error {
  if (error instanceof ExportReadError) return error
  if (error instanceof NotAListError) return new ExportReadError(NOT_AN_EXPORT)
  // The browser's decompressor reports a bad archive as a TypeError.
  if (error instanceof DamagedZipError || error instanceof CutShortError || error instanceof TypeError) return new ExportReadError(DAMAGED_EXPORT)
  return error instanceof Error ? error : new Error(String(error))
}

export async function scanExport(file: File, onProgress?: (share: number) => void): Promise<ExportScan> {
  const chats = new Map<string, ImportedChatSummary>()
  let source: ExportFileSource | null = null, skipped = 0, groupedByDay = false
  try {
    for await (const item of found(file, onProgress)) {
      if (!item.chat) { skipped++; continue }
      source ??= item.source
      groupedByDay ||= item.groupedByDay === true
      const summary = importedChatSummary(item.chat), known = chats.get(summary.sourceId)
      if (!known || summary.updatedAt >= known.updatedAt) chats.set(summary.sourceId, summary)
    }
  } catch (error) {
    throw readError(error)
  }
  if (!source) throw new ExportReadError(skipped > 0 ? NOT_AN_EXPORT : EMPTY_EXPORT)
  return { source, chats: [...chats.values()].sort((a, b) => b.updatedAt - a.updatedAt), skipped, groupedByDay }
}

/** Reads the chosen chats again, handing over one at a time. */
export async function readExportChats(file: File, chosen: ReadonlySet<string>, take: (chat: ImportedChat) => Promise<void>): Promise<void> {
  try {
    for await (const { chat } of found(file)) {
      if (!chat || !chosen.has(chat.sourceId)) continue
      await take(chat)
    }
  } catch (error) {
    throw readError(error)
  }
}
