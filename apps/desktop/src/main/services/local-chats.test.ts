import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findLocalChats, readLocalChat } from './local-chats-reader'
import { LocalChatsStore, type SavedChat } from './local-chats-store'

/** Made-up chats in the shapes Codex and Claude Code use. */
let home: string
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'overlay-chats-')) })
afterEach(() => { rmSync(home, { recursive: true, force: true }) })

const A = '0199aaaa-0000-7000-8000-000000000001', B = '0199aaaa-0000-7000-8000-000000000002', C = '0199aaaa-0000-7000-8000-000000000003'
function put(path: string, records: unknown[], pack = false): string {
  const file = join(home, path), text = Buffer.from(records.map(line => typeof line === 'string' ? line : JSON.stringify(line)).join('\n') + '\n')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, pack ? zstdCompressSync(text) : text)
  utimesSync(file, new Date('2026-12-20T00:00:00Z'), new Date('2026-12-20T00:00:00Z'))
  return file
}
const at = '2026-12-10T10:00:00.000Z'
const item = (payload: object) => ({ timestamp: at, type: 'response_item', payload })
const said = (role: string, ...texts: string[]) => item({ type: 'message', role, content: texts.map(text => ({ type: role === 'user' ? 'input_text' : 'output_text', text })) })
const meta = (id: string, source: unknown = 'cli') => ({ timestamp: at, type: 'session_meta', payload: { id, timestamp: at, cwd: '/work/site', source } })
const codex = (id: string) => `.codex/sessions/2026/12/10/rollout-2026-12-10T10-00-00-${id}.jsonl`

describe('Codex', () => {
  const session = [
    meta(A), said('developer', 'secret system prompt'),
    said('user', '# AGENTS.md instructions for /work/site', '<environment_context>x</environment_context>'),
    said('user', 'Fix the footer', '<image name=[Image #1]>'),
    item({ type: 'reasoning', summary: ['hidden reasoning'] }),
    said('assistant', 'Looking.'),
    item({ type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: 'npm test' }) }),
    item({ type: 'function_call_output', output: 'tool output' }),
    item({ type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/footer.tsx\n@@' }),
    'not json', { timestamp: at, type: 'event_msg', payload: { message: 'duplicate' } },
    said('assistant', 'Fixed.')
  ]
  const expected = [
    { role: 'user', text: 'Fix the footer', at: Date.parse(at), files: ['Image'] },
    { role: 'assistant', text: 'Looking.', at: Date.parse(at), actions: ['Ran npm test', 'Edited src/footer.tsx'] },
    { role: 'assistant', text: 'Fixed.', at: Date.parse(at) }
  ]

  it('reads what was said and done, compressed or not, and leaves the rest out', async () => {
    put(codex(A), session)
    put(`${codex(B)}.zst`, [meta(B), ...session.slice(1)], true)
    put('.codex/session_index.jsonl', [{ id: B, thread_name: 'Footer', updated_at: '2026-12-11T00:00:00Z' }])
    const found = await findLocalChats(home)
    expect(found.map(({ sourceId, title, cwd, updatedAt }) => ({ sourceId, title, cwd, updatedAt }))).toEqual([
      { sourceId: A, title: 'Fix the footer', cwd: '/work/site', updatedAt: Date.parse('2026-12-20T00:00:00Z') },
      { sourceId: B, title: 'Footer', cwd: '/work/site', updatedAt: Date.parse('2026-12-11T00:00:00Z') }
    ])
    for (const chat of found) expect((await readLocalChat(chat))!.messages).toEqual(expected)
  })

  it('skips sub-agents, chats without a question and damaged files', async () => {
    put(codex(A), [meta(A, { subagent: 'review' }), said('user', 'Review this')])
    put(codex(B), [meta(B), said('assistant', 'Hello')])
    mkdirSync(join(home, '.codex/archived_sessions'), { recursive: true })
    writeFileSync(join(home, `.codex/archived_sessions/rollout-2026-12-10T10-00-00-${C}.jsonl.zst`), 'not zstandard')
    expect(await findLocalChats(home)).toEqual([])
  })
})

describe('Claude Code', () => {
  const line = (type: 'user' | 'assistant', content: unknown, extra: object = {}) => ({ type, message: { role: type, content }, timestamp: at, cwd: '/work/api', sessionId: A, ...extra })
  it('reads what the person typed, and none of what the app added', async () => {
    put(`.claude/projects/-work-api/${A}.jsonl`, [
      { type: 'queue-operation' },
      line('user', 'Caveat', { isMeta: true }),
      line('user', '<command-name>/review</command-name><command-message>review</command-message><command-args>the diff</command-args>'),
      line('assistant', [{ type: 'thinking', thinking: 'hidden reasoning' }, { type: 'text', text: 'Reading.' }]),
      line('assistant', [{ type: 'tool_use', name: 'Bash', input: { command: 'git diff' } }]),
      line('user', [{ type: 'tool_result', content: 'tool output' }]),
      line('assistant', [{ type: 'text', text: 'Sub-agent' }], { isSidechain: true }),
      line('user', [{ type: 'text', text: '<system-reminder>x</system-reminder>' }, { type: 'text', text: 'Thanks' }, { type: 'image', source: {} }]),
      line('user', '<task-notification>done</task-notification>'),
      line('user', 'Summary of everything', { isCompactSummary: true }),
      { type: 'ai-title', aiTitle: 'Made title' }, { type: 'custom-title', customTitle: 'My title' }, { type: 'ai-title', aiTitle: 'Newer made title' }
    ])
    put(`.claude/projects/-work-api/${A}/subagents/agent-${B}.jsonl`, [line('user', 'Not a chat')])
    put('.claude/projects/-work-api/skill-injections.jsonl', [line('user', 'Not a chat')])
    const found = await findLocalChats(home)
    expect(found).toMatchObject([{ source: 'claude-code', sourceId: A, title: 'My title', cwd: '/work/api' }])
    expect((await readLocalChat(found[0]!))!.messages).toEqual([
      { role: 'user', text: '/review the diff', at: Date.parse(at) },
      { role: 'assistant', text: 'Reading.', at: Date.parse(at), actions: ['Ran git diff'] },
      { role: 'user', text: 'Thanks', at: Date.parse(at), files: ['Image'] }
    ])
  })
})

describe('imported copies', () => {
  const alice = { userId: 'alice', workspaceId: 'w' }
  const chat = (id: string): SavedChat => ({ id, source: 'codex', title: id, cwd: '/work', createdAt: 1, updatedAt: 1, messageCount: 1, listed: true })
  it('are kept for one person in one workspace, and only by the threads that need them after removal', async () => {
    const root = join(home, 'imported'), store = new LocalChatsStore(root)
    for (const id of ['codex:a', 'codex:b']) store.save(alice, chat(id), [{ role: 'user', text: id, at: null }])
    store.save(alice, chat('codex:a'), [{ role: 'user', text: 'again', at: null }])
    expect(store.all(alice)).toHaveLength(2)
    expect(store.all({ ...alice, userId: 'bob' })).toEqual([])
    expect(store.all({ ...alice, workspaceId: 'other' })).toEqual([])
    store.remove(alice, new Set(['codex:a', 'codex:b']), new Set(['codex:a']))
    expect(store.all(alice)).toMatchObject([{ id: 'codex:a', listed: false }])
    expect(await store.messages(alice, 'codex:a')).toMatchObject([{ text: 'again' }])
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.json'))
    expect(files).toHaveLength(2)
    expect(files.map(name => readFileSync(join(root, name), 'utf8')).join('')).not.toContain('codex:b')
  })

  it('of an export chat are kept in parts, unlisted, and never with a part missing', async () => {
    const store = new LocalChatsStore(join(home, 'imported'))
    const kept = { id: 'chatgpt:k1', source: 'chatgpt' as const, title: 'Lisbon', createdAt: 1, updatedAt: 2, messageCount: 3 }
    const say = (text: string) => ({ role: 'user' as const, text, at: null })
    await store.keep(alice, kept, 0, [say('one')])
    // Stopped there; the next try starts it again.
    await store.keep(alice, kept, 0, [say('one'), say('two')])
    await expect(store.keep(alice, kept, 3, [say('four')])).rejects.toThrow(/missing/)
    await store.keep(alice, kept, 2, [say('three')])
    expect(store.all(alice)).toMatchObject([{ id: 'chatgpt:k1', listed: false, messageCount: 3, cwd: null }])
    expect((await store.messages(alice, 'chatgpt:k1')).map(message => message.text)).toEqual(['one', 'two', 'three'])
    // Continued again, and stopped after the first part: the first thread's copy stays whole.
    await store.keep(alice, kept, 0, [say('one')])
    expect(await store.messages(alice, 'chatgpt:k1')).toHaveLength(3)
  })
})
