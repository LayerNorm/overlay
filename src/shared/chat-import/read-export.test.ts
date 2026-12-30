import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { deflateRawSync } from 'node:zlib'
import { build } from 'esbuild'
import type { ImportedChat } from '@overlay/desktop-bridge/imported-chats'
import { withPlainReplies } from './gemini-replies'
import { DAMAGED_EXPORT, EMPTY_EXPORT, ExportReadError, NOT_AN_EXPORT, readExportChats, scanExport } from './read-export'

/** Made-up exports in the shapes these apps are known to use. No real export has been checked yet. */
const node = (id: string, parent: string | null, children: string[], message: unknown) => ({ id, parent, children, message })
const said = (role: string, text: string, time: number, extra: object = {}) =>
  ({ author: { role }, create_time: time, recipient: 'all', content: { content_type: 'text', parts: [text] }, metadata: {}, ...extra })

const chatgpt = [{
  title: 'Lisbon trip', conversation_id: 'c-1', create_time: 1_780_000_000, update_time: 1_780_000_900, current_node: 'e',
  mapping: {
    root: node('root', null, ['s'], null),
    s: node('s', 'root', ['a'], said('system', 'secret system prompt', 1)),
    a: node('a', 's', ['b', 'old'], said('user', 'Plan \\"Lisbon\\" [5 days], {cheap}', 1_780_000_000, { metadata: { attachments: [{ name: 'budget.xlsx' }] } })),
    old: node('old', 'a', [], said('assistant', 'An answer that was regenerated', 1_780_000_010)),
    b: node('b', 'a', ['t'], { author: { role: 'assistant' }, create_time: 1_780_000_020, recipient: 'all', content: { content_type: 'thoughts', thoughts: [{ content: 'hidden reasoning' }] }, metadata: {} }),
    t: node('t', 'b', ['r'], { author: { role: 'assistant' }, create_time: 1_780_000_030, recipient: 'web.run', content: { content_type: 'code', text: '{"q":"x"}' }, metadata: {} }),
    r: node('r', 't', ['e'], said('tool', 'tool result', 1_780_000_040)),
    e: node('e', 'r', [], said('assistant', 'Stay in Graça.\uE200cite\uE202turn0\uE201', 1_780_000_050)),
  },
}, { title: 'Broken', mapping: {} }]

const claude = [{
  uuid: 'k-1', name: '', created_at: '2026-10-15T10:00:00Z', updated_at: '2026-10-15T10:05:00Z',
  chat_messages: [
    { uuid: '1', sender: 'human', created_at: '2026-10-15T10:00:00Z', text: 'Draft the board update', content: [{ type: 'text', text: 'Draft the board update' }], attachments: [{ file_name: 'notes.txt', extracted_content: 'private file text' }], files: [] },
    { uuid: '2', sender: 'assistant', created_at: '2026-10-15T10:01:00Z', text: '', content: [
      { type: 'thinking', thinking: 'hidden reasoning' }, { type: 'text', text: 'Looking.' }, { type: 'tool_use', name: 'web_search', input: {} },
      { type: 'tool_result', content: 'result' }, { type: 'text', text: 'Here is a draft.' },
    ], attachments: [], files: [] },
  ],
}]

const gemini = [
  { header: 'Gemini Apps', title: 'Prompted And day two?', time: '2026-12-03T09:10:00Z', products: ['Gemini Apps'], safeHtmlItem: [{ html: '<p>Start at <strong>Arashiyama</strong>.</p>' }] },
  { header: 'Gemini Apps', title: 'Prompted Two days in Kyoto', time: '2026-12-03T09:00:00Z', products: ['Gemini Apps'], safeHtmlItem: [{ html: '<ul><li>Fushimi Inari</li></ul>' }] },
  { header: 'Gemini Apps', title: 'Used an app', time: '2026-12-02T09:00:00Z', products: ['Gemini Apps'] },
]
const geminiHtml = `<html><body><div class="mdl-grid">${[['And day two?', 'Dec 3, 2026, 9:10:00\u202fAM CET', '<p>Start early.</p>'], ['Two days in Kyoto &amp; Nara', 'Dec 3, 2026, 9:00:00\u202fAM CET', '<p>Fushimi Inari.</p>']]
  .map(([q, d, a]) => `<div class="outer-cell mdl-cell"><div class="mdl-grid"><div class="header-cell"><p>Gemini Apps<br></p></div><div class="content-cell mdl-cell mdl-typography--body-1">Prompted&nbsp;${q}<br>${d}<br>${a}</div><div class="content-cell mdl-typography--body-1 mdl-typography--text-right"></div><div class="content-cell mdl-typography--caption"><b>Products:</b><br>&emsp;Gemini Apps<br></div></div></div>`).join('')}</div></body></html>`

/** The smallest archive that is still a real one: each file, the list of files, and the end record. */
function archive(files: Record<string, string | Buffer>): Buffer {
  const bodies: Buffer[] = [], directory: Buffer[] = []
  let offset = 0
  for (const [path, content] of Object.entries(files)) {
    const name = Buffer.from(path), data = Buffer.from(content as string), packed = deflateRawSync(data)
    const local = Buffer.alloc(30), entry = Buffer.alloc(46)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26)
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20)
    entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42)
    bodies.push(local, name, packed); directory.push(entry, name)
    offset += 30 + name.length + packed.length
  }
  const list = Buffer.concat(directory), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...bodies, list, end])
}
function zip(files: Record<string, string | Buffer>): File {
  return new File([new Uint8Array(archive(files))], 'export.zip')
}
async function readAll(file: File): Promise<ImportedChat[]> {
  const chats: ImportedChat[] = []
  await readExportChats(file, new Set((await scanExport(file)).chats.map(chat => chat.sourceId)), async chat => { chats.push(withPlainReplies(chat)) })
  return chats
}

test('ChatGPT: the branch last seen, without system prompts, reasoning or citation marks', async () => {
  const file = zip({ 'user.json': '{}', 'conversations.json': JSON.stringify(chatgpt), 'chat.html': '<html>' })
  const scan = await scanExport(file)
  assert.deepEqual([scan.source, scan.chats.length, scan.skipped], ['chatgpt', 1, 1])
  assert.deepEqual(scan.chats[0], { source: 'chatgpt', sourceId: 'c-1', title: 'Lisbon trip', createdAt: 1_780_000_000_000, updatedAt: 1_780_000_900_000, messageCount: 3 })
  const [chat] = await readAll(file)
  assert.deepEqual(chat!.messages, [
    { role: 'user', text: 'Plan \\"Lisbon\\" [5 days], {cheap}', at: 1_780_000_000_000, files: ['budget.xlsx'] },
    { role: 'assistant', text: '', at: 1_780_000_030_000, actions: ['Searched the web'] },
    { role: 'assistant', text: 'Stay in Graça.', at: 1_780_000_050_000 },
  ])
})

test('ChatGPT: large exports are split into several files, sometimes inside a second zip', async () => {
  const second = [{ ...chatgpt[0], conversation_id: 'c-2', update_time: 1_790_000_000 }]
  const parts = { 'conversations-000.json': JSON.stringify([chatgpt[0]]), 'conversations-001.json': JSON.stringify(second) }
  assert.deepEqual((await scanExport(zip(parts))).chats.map(chat => chat.sourceId), ['c-2', 'c-1'])
  assert.equal((await scanExport(zip({ 'Activity/Conversations__1.zip': archive(parts) }))).chats.length, 2)
})

test('Claude: text and tools in order, file names without their contents, and a title when there is none', async () => {
  const [chat] = await readAll(zip({ 'conversations.json': JSON.stringify(claude), 'users.json': '[]' }))
  assert.equal(chat!.title, 'Draft the board update')
  assert.deepEqual(chat!.messages.map(({ role, text, actions, files }) => ({ role, text, actions, files })), [
    { role: 'user', text: 'Draft the board update', actions: undefined, files: ['notes.txt'] },
    { role: 'assistant', text: 'Looking.', actions: ['Searched the web'], files: undefined },
    { role: 'assistant', text: 'Here is a draft.', actions: undefined, files: undefined },
  ])
  assert.doesNotMatch(JSON.stringify(chat), /hidden reasoning|private file text/)
})

test('Claude: an edited message keeps only the last branch', async () => {
  const message = (uuid: string, parent: string, sender: string, text: string, minute: number) =>
    ({ uuid, parent_message_uuid: parent, sender, text, content: [], created_at: `2026-10-15T10:0${minute}:00Z` })
  const [chat] = await readAll(new File([JSON.stringify([{ uuid: 'k-2', name: 'Edited', chat_messages: [
    message('1', 'root', 'human', 'First try', 0), message('2', '1', 'assistant', 'Old answer', 1),
    message('3', 'root', 'human', 'Second try', 2), message('4', '3', 'assistant', 'New answer', 3),
  ] }])], 'conversations.json'))
  assert.deepEqual(chat!.messages.map(item => item.text), ['Second try', 'New answer'])
})

test('Gemini: activity in JSON or HTML is grouped by day, oldest first', async () => {
  const json = zip({ 'Takeout/My Activity/Gemini Apps/MyActivity.json': JSON.stringify(gemini) })
  const scan = await scanExport(json)
  assert.deepEqual([scan.source, scan.groupedByDay, scan.chats.length, scan.skipped], ['gemini', true, 1, 1])
  const [chat] = await readAll(json)
  assert.equal(chat!.title, 'Two days in Kyoto')
  assert.deepEqual(chat!.messages.map(item => item.text), ['Two days in Kyoto', '- Fushimi Inari', 'And day two?', 'Start at **Arashiyama**.'])
  const [html] = await readAll(zip({ 'Takeout/My Activity/Gemini Apps/MyActivity.html': geminiHtml }))
  assert.deepEqual(html!.messages.map(item => item.text), ['Two days in Kyoto & Nara', 'Fushimi Inari.', 'And day two?', 'Start early.'])
  assert.ok(html!.createdAt > Date.parse('2026-12-02') && html!.createdAt < Date.parse('2026-12-05'))
})

test('a wrong, damaged or empty file says what is wrong', async () => {
  const fails = async (file: File, message: string) => await assert.rejects(scanExport(file), (error: Error) => {
    assert.ok(error instanceof ExportReadError, String(error))
    assert.equal(error.message, message)
    return true
  })
  await fails(new File(['hello'], 'holiday.pdf'), NOT_AN_EXPORT)
  await fails(zip({ 'photo.jpg': 'x' }), NOT_AN_EXPORT)
  await fails(new File(['{"a":1}'], 'conversations.json'), NOT_AN_EXPORT)
  await fails(new File(['[{"a":1}]'], 'conversations.json'), NOT_AN_EXPORT)
  await fails(new File(['[]'], 'conversations.json'), EMPTY_EXPORT)
  await fails(new File([JSON.stringify(chatgpt).slice(0, -40)], 'conversations.json'), DAMAGED_EXPORT)
  const whole = await zip({ 'conversations.json': JSON.stringify(chatgpt) }).arrayBuffer()
  await fails(new File([whole.slice(0, whole.byteLength - 30)], 'export.zip'), DAMAGED_EXPORT)
  const broken = new Uint8Array(whole.slice(0))
  broken.fill(255, 60, 120)
  await fails(new File([broken], 'export.zip'), DAMAGED_EXPORT)
})

test('items split across pieces of the file are still read whole', async () => {
  const text = JSON.stringify(Array.from({ length: 300 }, (_, index) => ({ ...claude[0], uuid: `k-${index}`, name: `Chat é ${index}, "x"]` })), null, 2)
  const scan = await scanExport(new File([text], 'conversations.json'))
  assert.equal(scan.chats.length, 300)
  assert.ok(scan.chats.every(chat => /^Chat é \d+, "x"\]$/.test(chat.title)))
})

test('the worker loads and reads a file without a page', async () => {
  const built = await build({
    entryPoints: [fileURLToPath(new URL('../../features/chat-import/lib/export.worker.ts', import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'iife', logLevel: 'silent',
  })
  // What a browser gives a worker: no `document` or `window`.
  const replies: { kind: string; scan?: { chats: unknown[] } }[] = []
  let finish = () => {}
  const ended = new Promise<void>(resolve => { finish = resolve })
  const scope: Record<string, unknown> = {
    TextDecoder, TextDecoderStream, DecompressionStream, TransformStream, ReadableStream, Blob, File, Response, URL,
    postMessage(reply: { kind: string }) { replies.push(reply); if (reply.kind !== 'progress' && reply.kind !== 'ready') finish() },
  }
  runInNewContext(built.outputFiles[0]!.text, scope)
  const start = scope.onmessage as (event: { data: unknown }) => void
  start({ data: { kind: 'scan', file: zip({ 'Takeout/My Activity/Gemini Apps/MyActivity.html': geminiHtml }) } })
  await ended
  assert.equal(replies.at(-1)!.kind, 'scanned')
  assert.equal(replies.at(-1)!.scan!.chats.length, 1)
})
