import { createReadStream } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { createZstdDecompress } from 'node:zlib'
import {
  importedChat, importedChatTitle, importedTime, tidyImportedMessages, type ComputerChatSource, type ImportedChat, type ImportedMessage
} from '@overlay/desktop-bridge/imported-chats'

/**
 * Reads the chats Codex and Claude Code keep on this computer (internal/develop/chat-import.md). Their files are only
 * read, never changed. Listing reads the start and end of each file, because together they can be several gigabytes.
 */
export type FoundChat = {
  source: ComputerChatSource
  sourceId: string
  path: string
  title: string
  cwd: string | null
  createdAt: number
  updatedAt: number
}

type Record_ = Record<string, unknown>
const HEAD_BYTES = 2 * 1024 * 1024
const TAIL_BYTES = 256 * 1024
const READ_AT_ONCE = 16
const MAX_CHATS = 3_000
const UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i

const record = (value: unknown): Record_ | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record_ : null
const string = (value: unknown): string => typeof value === 'string' ? value : ''
const records = (value: unknown): Record_[] => (Array.isArray(value) ? value : []).map(record).filter(entry => entry !== null)

function parse(line: string): Record_ | null {
  try { return record(JSON.parse(line)) } catch { return null }
}

/** The file's lines, stopping after `limit` bytes of text when given. */
async function* lines(path: string, limit = Infinity): AsyncGenerator<string> {
  const file = createReadStream(path)
  const unpacked = path.endsWith('.zst') ? file.pipe(createZstdDecompress()) : file
  // An error in the file has to reach the reader of the unpacked text.
  if (unpacked !== file) file.on('error', error => unpacked.destroy(error))
  const reader = createInterface({ input: unpacked, crlfDelay: Infinity })
  let failure: Error | null = null
  unpacked.on('error', error => { failure = error; reader.close() })
  let read = 0
  try {
    for await (const line of reader) {
      yield line
      read += line.length
      if (read > limit) return
    }
    if (failure) throw failure
  } finally {
    reader.close()
    unpacked.destroy()
    file.destroy()
  }
}

async function inTurn<T, R>(items: readonly T[], run: (item: T) => Promise<R | null>): Promise<R[]> {
  const results: R[] = []
  let next = 0
  await Promise.all(Array.from({ length: READ_AT_ONCE }, async () => {
    while (next < items.length) {
      const item = items[next++]!
      // One unreadable file doesn't stop the others.
      const result = await run(item).catch(() => null)
      if (result) results.push(result)
    }
  }))
  return results
}

const names = async (path: string) => await readdir(path).catch(() => [] as string[])

// Codex

/** Text Codex adds to what the person wrote: its instructions, the environment and what the app shows. */
const CODEX_ADDED = /^\s*(?:# AGENTS\.md|<(?:environment_context|turn_aborted|recommended_plugins|system_instruction|codex_internal_context|in-app-browser-context|external_codex_apps_|skill|user_instructions|permissions))/

function codexAction(item: Record_): string | null {
  if (item.type === 'web_search_call') return 'Searched the web'
  const name = string(item.name)
  if (!name || name === 'update_plan' || name === 'write_stdin') return null
  const source = string(item.arguments) || string(item.input)
  if (name === 'apply_patch') {
    const files = [...source.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)].map(match => match[1]!)
    return files.length ? `Edited ${files.join(', ')}` : 'Edited files'
  }
  if (name === 'view_image') return 'Looked at an image'
  if (/^(?:shell|exec|exec_command|local_shell|shell_command)$/.test(name)) {
    const input = parse(source)
    const command = input?.command ?? input?.cmd ?? (input ? null : source)
    // `bash -lc "…"` is how Codex runs everything; only the last part says anything.
    const said = Array.isArray(command) ? string(command.at(-1)) : string(command)
    return said ? `Ran ${said}` : 'Ran a command'
  }
  return `Used ${name}`
}

export function codexMessage(line: Record_): ImportedMessage | null {
  const item = line.type === 'response_item' ? record(line.payload) : null
  if (!item) return null
  const at = importedTime(line.timestamp)
  if (item.type === 'message' && (item.role === 'user' || item.role === 'assistant')) {
    const texts: string[] = [], files: string[] = []
    for (const block of records(item.content)) {
      const text = string(block.text)
      if (block.type === 'input_image' || /^\s*<image name/.test(text)) files.push('Image')
      else if (/^\s*<\/image>\s*$/.test(text) || (item.role === 'user' && CODEX_ADDED.test(text))) continue
      else if (text) texts.push(text)
    }
    return { role: item.role, text: texts.join('\n'), at, ...(files.length ? { files: [...new Set(files)] } : {}) }
  }
  if (item.type === 'function_call' || item.type === 'custom_tool_call' || item.type === 'web_search_call' || item.type === 'local_shell_call') {
    const action = codexAction(item)
    return action ? { role: 'assistant', text: '', at, actions: [action] } : null
  }
  return null
}

/** Most of a session's bytes are tool output and hidden reasoning, which aren't worth parsing. */
const codexWanted = (line: string) => /"type":\s*"(?:response_item|session_meta)"/.test(line.slice(0, 300))

async function codexFiles(home: string): Promise<string[]> {
  const root = join(home, '.codex')
  const files = (await names(join(root, 'archived_sessions'))).map(name => join(root, 'archived_sessions', name))
  const sessions = join(root, 'sessions')
  for (const year of await names(sessions)) {
    for (const month of await names(join(sessions, year))) {
      for (const day of await names(join(sessions, year, month))) {
        for (const name of await names(join(sessions, year, month, day))) files.push(join(sessions, year, month, day, name))
      }
    }
  }
  return files.filter(path => /^rollout-.*\.jsonl(?:\.zst)?$/.test(basename(path)) && UUID.test(basename(path)))
}

async function codexTitles(home: string): Promise<Map<string, { title: string; updatedAt: number | null }>> {
  const titles = new Map<string, { title: string; updatedAt: number | null }>()
  try {
    for await (const line of lines(join(home, '.codex', 'session_index.jsonl'))) {
      const entry = parse(line)
      if (string(entry?.id)) titles.set(string(entry!.id), { title: string(entry!.thread_name), updatedAt: importedTime(entry!.updated_at) })
    }
  } catch { /* Without it, titles come from the first message. */ }
  return titles
}

async function codexChat(path: string, titles: Awaited<ReturnType<typeof codexTitles>>): Promise<FoundChat | null> {
  // The date in the name can hold no uuid, so the last match is the id.
  const sourceId = UUID.exec(basename(path).replace(/^rollout-[\dT-]+?-(?=[0-9a-f]{8}-)/i, ''))?.[1]
  if (!sourceId) return null
  let cwd: string | null = null, createdAt: number | null = null, first: ImportedMessage | null = null, meta = false
  for await (const text of lines(path, HEAD_BYTES)) {
    if (!codexWanted(text)) continue
    const line = parse(text)
    if (!line) continue
    if (line.type === 'session_meta' && !meta) {
      const payload = record(line.payload)
      // Work Codex handed to a sub-agent isn't a chat the person had.
      if (record(payload?.source)?.subagent !== undefined) return null
      meta = true
      cwd = string(payload?.cwd) || null
      createdAt = importedTime(payload?.timestamp) ?? importedTime(line.timestamp)
    } else {
      const said = codexMessage(line)
      if (said?.role === 'user' && said.text.trim()) { first = said; break }
    }
  }
  if (!first) return null
  const known = titles.get(sourceId), { mtimeMs } = await stat(path)
  const started = createdAt ?? first.at ?? Math.round(mtimeMs)
  return {
    source: 'codex', sourceId, path, cwd, title: importedChatTitle(known?.title, [first]), createdAt: started,
    // Compressing an old session gives its file a new date.
    updatedAt: Math.max(started, path.endsWith('.zst') ? known?.updatedAt ?? started : Math.round(mtimeMs))
  }
}

// Claude Code

const CLAUDE_ADDED = /^\s*<(?:system-reminder|task-notification|local-command-|ci-monitor-event|ide_|user-prompt-submit-hook)/

function claudeText(text: string): string {
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text)
  if (command) {
    const name = command[1]!.trim()
    return `${name.startsWith('/') ? name : `/${name}`} ${/<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim() ?? ''}`.trim()
  }
  const shell = /^\s*<bash-input>([\s\S]*?)<\/bash-input>/.exec(text)
  if (shell) return `!${shell[1]!.trim()}`
  if (CLAUDE_ADDED.test(text) || /^\s*<bash-(?:stdout|stderr)>/.test(text)) return ''
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
}

function claudeAction(name: string, input: Record_ | null): string | null {
  const file = string(input?.file_path) || string(input?.notebook_path) || string(input?.path)
  if (name === 'Bash') return `Ran ${string(input?.command) || 'a command'}`
  if (name === 'Read') return `Read ${file || 'a file'}`
  if (/^(?:Edit|MultiEdit|Write|NotebookEdit)$/.test(name)) return `Edited ${file || 'a file'}`
  if (name === 'Grep' || name === 'Glob') return `Searched for ${string(input?.pattern) || 'files'}`
  if (name === 'WebSearch') return `Searched the web for ${string(input?.query) || 'something'}`
  if (name === 'WebFetch') return `Read ${string(input?.url) || 'a web page'}`
  if (name === 'Task' || name === 'Agent') return `Asked a sub-agent: ${string(input?.description) || 'a task'}`
  if (/^(?:TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet|ToolSearch)$/.test(name)) return null
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
  return mcp ? `Used ${mcp[2]} (${mcp[1]})` : name ? `Used ${name}` : null
}

export function claudeCodeMessage(line: Record_): ImportedMessage | null {
  if ((line.type !== 'user' && line.type !== 'assistant') || line.isMeta === true || line.isSidechain === true
    || line.isCompactSummary === true || line.promptSource === 'system') return null
  const content = record(line.message)?.content, at = importedTime(line.timestamp), role = line.type
  if (typeof content === 'string') return { role, text: role === 'user' ? claudeText(content) : content, at }
  const texts: string[] = [], actions: string[] = [], files: string[] = []
  for (const block of records(content)) {
    if (block.type === 'text') texts.push(role === 'user' ? claudeText(string(block.text)) : string(block.text))
    else if (block.type === 'image') files.push('Image')
    else if (block.type === 'document') files.push(string(block.title) || 'Document')
    else if (block.type === 'tool_use') {
      const action = claudeAction(string(block.name), record(block.input))
      if (action) actions.push(action)
    }
  }
  return {
    role, text: texts.filter(text => text.trim()).join('\n'), at,
    ...(actions.length ? { actions } : {}), ...(files.length ? { files } : {})
  }
}

const claudeWanted = (line: string) => /"type":\s*"(?:user|assistant)"/.test(line)
const CLAUDE_TITLE = /"type":\s*"(?:custom-title|ai-title|summary)"/

/** A title the person gave wins over one the app made. */
function claudeTitle(line: Record_, titles: { custom?: string; made?: string }) {
  if (line.type === 'custom-title') titles.custom = string(line.customTitle) || titles.custom
  else if (line.type === 'ai-title') titles.made = string(line.aiTitle) || titles.made
  else if (line.type === 'summary') titles.made ??= string(line.summary) || undefined
}

async function tail(path: string, size: number): Promise<string[]> {
  const file = await open(path)
  try {
    const length = Math.min(size, TAIL_BYTES), buffer = Buffer.alloc(length)
    await file.read(buffer, 0, length, size - length)
    const text = buffer.toString('utf8').split('\n')
    // The first line is usually cut in half.
    return length < size ? text.slice(1) : text
  } finally {
    await file.close()
  }
}

async function claudeCodeChat(path: string): Promise<FoundChat | null> {
  const titles: { custom?: string; made?: string } = {}
  let cwd: string | null = null, first: ImportedMessage | null = null
  for await (const text of lines(path, HEAD_BYTES)) {
    if (CLAUDE_TITLE.test(text)) { const line = parse(text); if (line) claudeTitle(line, titles) }
    if (!claudeWanted(text)) continue
    const line = parse(text)
    if (!line) continue
    cwd ??= string(line.cwd) || null
    const said = claudeCodeMessage(line)
    if (said?.role === 'user' && said.text.trim()) { first = said; break }
  }
  if (!first) return null
  const { mtimeMs, size } = await stat(path)
  for (const text of await tail(path, size)) {
    const line = CLAUDE_TITLE.test(text) ? parse(text) : null
    if (line) claudeTitle(line, titles)
  }
  const createdAt = first.at ?? Math.round(mtimeMs)
  return {
    source: 'claude-code', sourceId: basename(path, '.jsonl'), path, cwd, createdAt,
    title: importedChatTitle(titles.custom ?? titles.made, [first]), updatedAt: Math.max(createdAt, Math.round(mtimeMs))
  }
}

async function claudeCodeFiles(home: string): Promise<string[]> {
  const root = join(home, '.claude', 'projects')
  const files: string[] = []
  for (const project of await names(root)) {
    // Sub-agents' chats are in folders of their own.
    for (const name of await names(join(root, project))) {
      if (name.endsWith('.jsonl') && UUID.test(name)) files.push(join(root, project, name))
    }
  }
  return files
}

/** Every chat the person had in these apps, last used first. */
export async function findLocalChats(home: string): Promise<FoundChat[]> {
  const [titles, codex, claude] = await Promise.all([codexTitles(home), codexFiles(home), claudeCodeFiles(home)])
  const found = [
    ...await inTurn(codex, async path => await codexChat(path, titles)),
    ...await inTurn(claude, claudeCodeChat)
  ].sort((a, b) => b.updatedAt - a.updatedAt)
  const byId = new Map<string, FoundChat>()
  for (const chat of found) {
    const id = `${chat.source}:${chat.sourceId}`
    if (!byId.has(id)) byId.set(id, chat)
  }
  return [...byId.values()].slice(0, MAX_CHATS)
}

/** The whole chat. Its dates and title are the ones it was listed with. */
export async function readLocalChat(chat: FoundChat): Promise<ImportedChat | null> {
  const wanted = chat.source === 'codex' ? codexWanted : claudeWanted
  const read = chat.source === 'codex' ? codexMessage : claudeCodeMessage
  const messages: ImportedMessage[] = []
  for await (const text of lines(chat.path)) {
    const line = wanted(text) ? parse(text) : null
    const message = line ? read(line) : null
    if (message) messages.push(message)
  }
  return importedChat({
    source: chat.source, sourceId: chat.sourceId, title: chat.title, createdAt: chat.createdAt, updatedAt: chat.updatedAt,
    messages: tidyImportedMessages(messages)
  })
}
