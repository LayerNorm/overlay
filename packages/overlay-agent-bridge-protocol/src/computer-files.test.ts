import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import {
  COMPUTER_TEXT_MAX_BYTES,
  applyComputerFileEdits,
  computerEditFileFields,
  computerImageInfo,
  computerTerminalDriverArgs,
  computerTerminalVariants,
  computerToolRequiresApproval,
  editComputerTextFile,
  hostCapabilitiesSchema,
  localToolRequestSchema,
  readComputerTextFile,
  viewComputerImageFile,
} from './index'

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const code = (result: { success: boolean; code?: string }) => result.success ? 'ok' : result.code

/** One file in memory. `limit` cuts reads short, like a person's own computer does. */
function memoryFile(initial: string | Uint8Array | null, limit = Infinity) {
  let bytes: Uint8Array | null = initial === null ? null : new Uint8Array(Buffer.from(initial as string))
  return {
    sha256,
    read: async () => bytes && { bytes: bytes.subarray(0, Math.min(limit, bytes.length)), totalBytes: bytes.length },
    replace: async ({ contents, expectedRevision }: { contents: Uint8Array; expectedRevision: string }) => {
      if (sha256(bytes!) !== expectedRevision) throw Object.assign(new Error('changed'), { code: 'stale_revision' })
      bytes = contents
    },
    set: (text: string) => { bytes = new Uint8Array(Buffer.from(text)) },
    text: () => Buffer.from(bytes!).toString('utf8'),
  }
}

test('edits match exactly, use the original text, and apply together or not at all', () => {
  const edit = (text: string, ...edits: Parameters<typeof applyComputerFileEdits>[1]) => {
    const result = applyComputerFileEdits(text, edits)
    return result.success ? result.text : result.code
  }
  assert.equal(edit('a b c', { oldText: 'a', newText: 'b' }, { oldText: 'b', newText: 'a' }), 'b a c')
  assert.equal(edit('x x x', { oldText: 'x', newText: '$&', replaceAll: true }), '$& $& $&')
  assert.equal(edit('x x', { oldText: 'x', newText: 'y' }), 'text_not_unique')
  assert.equal(edit('aaa', { oldText: 'aa', newText: 'b' }), 'text_not_unique')
  assert.equal(edit('abc', { oldText: 'ab', newText: '1' }, { oldText: 'bc', newText: '2' }), 'overlapping_edits')
  assert.equal(edit('abc', { oldText: 'a', newText: '1' }, { oldText: 'z', newText: '2' }), 'text_not_found')
  assert.equal(edit('abc', { oldText: 'a', newText: 'a' }), 'no_change')
  assert.equal(edit('abc', { oldText: 'a', newText: '\ud800' }), 'not_text')
  assert.equal(edit('abc', { oldText: 'a', newText: '\0' }), 'not_text')
  const crlf = applyComputerFileEdits('a\r\nb', [{ oldText: 'a\nb', newText: 'c' }])
  assert.match(crlf.success ? '' : crlf.error, /Windows line endings/)
})

test('an edit keeps the byte order mark, line endings and missing final newline', async () => {
  const file = memoryFile('\ufeffé 🙂\r\nlast')
  const read = await readComputerTextFile(file, { path: '/a' })
  assert.ok(read.success && read.revision)
  const edited = await editComputerTextFile(file, { path: '/a', expectedRevision: read.revision, edits: [{ oldText: '🙂', newText: '👍' }] })
  assert.ok(edited.success)
  assert.equal(file.text(), '\ufeffé 👍\r\nlast')
  assert.deepEqual([edited.linesAdded, edited.linesRemoved, edited.created], [1, 1, false])
  const again = await readComputerTextFile(file, { path: '/a' })
  assert.equal(again.success && again.revision, edited.revision)
})

test('a repeated insertion never applies twice, even when its result was lost', async () => {
  const file = memoryFile('import a\n')
  const input = { path: '/a', expectedRevision: sha256(Buffer.from('import a\n')), edits: [{ oldText: 'import a\n', newText: 'import a\nimport b\n' }] }
  const lost = { ...file, replace: async (save: Parameters<typeof file.replace>[0]) => { await file.replace(save); throw new Error('connection lost') } }
  await assert.rejects(editComputerTextFile(lost, input), /connection lost/)
  assert.equal(code(await editComputerTextFile(file, input)), 'stale_revision')
  assert.equal(file.text(), 'import a\nimport b\n')
})

test('a change between the read and the save is kept', async () => {
  const file = memoryFile('old')
  const racing = { ...file, read: async () => { const read = await file.read(); file.set('theirs'); return read } }
  assert.equal(code(await editComputerTextFile(racing, { path: '/a', expectedRevision: sha256(Buffer.from('old')), edits: [{ oldText: 'old', newText: 'mine' }] })), 'stale_revision')
  assert.equal(file.text(), 'theirs')
})

test('partial, large, binary and missing files cannot be edited', async () => {
  const attempt = async (file: ReturnType<typeof memoryFile>, revision = '0'.repeat(64)) =>
    code(await editComputerTextFile(file, { path: '/a', expectedRevision: revision, edits: [{ oldText: 'a', newText: 'b' }] }))
  assert.equal(await attempt(memoryFile('abc', 2), sha256(Buffer.from('ab'))), 'file_too_large')
  const large = 'a'.repeat(COMPUTER_TEXT_MAX_BYTES + 1)
  assert.equal(await attempt(memoryFile(large), sha256(Buffer.from(large))), 'file_too_large')
  const growing = 'a' + 'b'.repeat(COMPUTER_TEXT_MAX_BYTES - 1)
  assert.equal(code(await editComputerTextFile(memoryFile(growing), { path: '/a', expectedRevision: sha256(Buffer.from(growing)), edits: [{ oldText: 'ab', newText: 'abc' }] })), 'file_too_large')
  for (const bytes of [Buffer.from([0x61, 0xff]), Buffer.from([0x61, 0])]) assert.equal(await attempt(memoryFile(bytes), sha256(bytes)), 'not_text')
  assert.equal(await attempt(memoryFile(null)), 'not_found')
})

test('reads return lines with the whole file\'s revision, and no revision for part of a file', async () => {
  const file = memoryFile('1\n2\n3')
  const part = await readComputerTextFile(file, { path: '/a', startLine: 2, lineCount: 1 })
  assert.deepEqual(part, { success: true, path: '/a', contents: '2\n', bytes: 5, truncated: false, startLine: 2, endLine: 2, totalLines: 3, revision: sha256(Buffer.from('1\n2\n3')) })
  assert.equal(code(await readComputerTextFile(file, { path: '/a', startLine: 9 })), 'line_out_of_range')
  const empty = await readComputerTextFile(memoryFile(''), { path: '/a' })
  assert.deepEqual([empty.success && empty.contents, empty.success && Boolean(empty.revision)], ['', true])

  const cut = await readComputerTextFile(memoryFile('1\n2\n3\n', 3), { path: '/a' })
  assert.deepEqual(cut.success && [cut.contents, cut.truncated, cut.bytes, 'revision' in cut], ['1\n2', true, 6, false])
  assert.equal(code(await readComputerTextFile(memoryFile('1\n2\n3\n', 3), { path: '/a', startLine: 3 })), 'line_out_of_range')
  const large = await readComputerTextFile(memoryFile('line\n'.repeat(100_000)), { path: '/a', startLine: 99_999 })
  assert.deepEqual(large.success && [large.contents, large.truncated, 'revision' in large], ['line\nline\n', false, false])
  const binary = await readComputerTextFile(memoryFile(Buffer.from([0x61, 0xff])), { path: '/a' })
  assert.equal(binary.success && 'revision' in binary, false)
})

test('a large file is never decoded past the read limit', async (t) => {
  const bytes = new Uint8Array(4 * 1024 * 1024).map((_, index) => index % 4 === 3 ? 10 : 97)
  const file = { sha256, read: async () => ({ bytes, totalBytes: bytes.length }) }
  const decode = TextDecoder.prototype.decode
  let largest = 0
  t.mock.method(TextDecoder.prototype, 'decode', function (this: InstanceType<typeof TextDecoder>, ...args: Parameters<typeof decode>) {
    largest = Math.max(largest, args[0]?.byteLength ?? 0)
    return decode.apply(this, args)
  })
  const whole = await readComputerTextFile(file, { path: '/log' })
  assert.deepEqual(whole.success && [whole.contents.length, whole.truncated, whole.totalLines, 'revision' in whole, 'endLine' in whole],
    [COMPUTER_TEXT_MAX_BYTES, true, 1024 * 1024, false, false])
  const tail = await readComputerTextFile(file, { path: '/log', startLine: 1024 * 1024 })
  assert.deepEqual(tail.success && [tail.contents, tail.truncated, tail.endLine], ['aaa\n', false, 1024 * 1024])
  const manyLines = await readComputerTextFile(file, { path: '/log', startLine: 2, lineCount: 10_000 })
  assert.deepEqual(manyLines.success && [manyLines.contents.length, manyLines.endLine], [40_000, 10_001])
  const rest = await readComputerTextFile(file, { path: '/log', startLine: 2 })
  assert.deepEqual(rest.success && [rest.contents.length, rest.truncated, 'endLine' in rest], [COMPUTER_TEXT_MAX_BYTES, true, false])
  assert.ok(largest > 0 && largest <= COMPUTER_TEXT_MAX_BYTES, `decoded ${largest} bytes at once`)
})

test('the read limit never returns half a character, and invalid bytes stay within it', async () => {
  const text = 'a' + '🙂'.repeat(COMPUTER_TEXT_MAX_BYTES / 4)
  const cut = await readComputerTextFile(memoryFile(text), { path: '/a' })
  assert.ok(cut.success && cut.truncated)
  assert.equal(cut.contents, text.slice(0, cut.contents.length))
  assert.ok(!cut.contents.includes('\ufffd'))
  const invalid = await readComputerTextFile(memoryFile(new Uint8Array(COMPUTER_TEXT_MAX_BYTES).fill(0xff)), { path: '/a' })
  assert.ok(invalid.success && invalid.truncated && Buffer.byteLength(invalid.contents) <= COMPUTER_TEXT_MAX_BYTES)
})

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64')
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 2, 0, 3, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x12, 0xff, 0xd9])

test('images are recognized by their contents, and damaged or huge ones are refused', async () => {
  assert.deepEqual(computerImageInfo(PNG), { mediaType: 'image/png', width: 1, height: 1 })
  assert.deepEqual(computerImageInfo(GIF), { mediaType: 'image/gif', width: 1, height: 1 })
  assert.deepEqual(computerImageInfo(WEBP), { mediaType: 'image/webp', width: 1, height: 1 })
  assert.deepEqual(computerImageInfo(JPEG), { mediaType: 'image/jpeg', width: 3, height: 2 })
  for (const image of [PNG, GIF, WEBP, JPEG]) {
    for (let length = 0; length < image.length; length++) assert.equal(computerImageInfo(image.subarray(0, length)), null)
  }
  assert.equal(code(await viewComputerImageFile(memoryFile('<svg xmlns="http://www.w3.org/2000/svg"/>'), { path: '/a.png' })), 'not_image')
  assert.equal(code(await viewComputerImageFile(memoryFile(PNG, 40), { path: '/a.png' })), 'file_too_large')
  assert.equal(code(await viewComputerImageFile(memoryFile(Buffer.alloc(512 * 1024 + 1)), { path: '/a.png' })), 'file_too_large')
  const huge = Buffer.from(PNG); huge.writeUInt32BE(8_001, 16)
  assert.equal(code(await viewComputerImageFile(memoryFile(huge), { path: '/a.png' })), 'image_too_large')
  const viewed = await viewComputerImageFile(memoryFile(PNG), { path: '/no-extension' })
  assert.equal(viewed.success && viewed.mediaType, 'image/png')
})

test('the protocol accepts the new features, and every terminal write asks', () => {
  assert.equal(hostCapabilitiesSchema.safeParse({
    protocolVersion: 1, hostVersion: '0.9.0', platform: 'darwin', filesystem: { mode: 'all_user_files' },
    localTools: { version: 1, os: 'darwin', homeDirectory: '/Users/dev', features: ['exec', 'files', 'terminal', 'screenshot', 'input', 'browser', 'file_replace', 'terminal_input'] },
  }).success, true)
  const largest = Buffer.alloc(COMPUTER_TEXT_MAX_BYTES).toString('base64')
  assert.equal(localToolRequestSchema.safeParse({ kind: 'replace_file', path: '/a', contentsBase64: largest, expectedRevision: '0'.repeat(64) }).success, true)
  assert.equal(localToolRequestSchema.safeParse({ kind: 'replace_file', path: '/a', contentsBase64: '' }).success, false)
  assert.equal(computerEditFileFields.path.safeParse('src/a.ts').success, false)
  assert.equal(computerEditFileFields.path.safeParse('C:\\src\\a.ts').success, true)
  const write = { action: 'write' as const, id: 't-0123456789ab', text: 'y', submit: true, inputOffset: 0 }
  assert.equal(computerTerminalVariants.safeParse(write).success, true)
  assert.equal(computerTerminalVariants.safeParse({ ...write, text: 'é'.repeat(257) }).success, false)
  assert.equal(computerTerminalVariants.safeParse({ ...write, inputOffset: undefined }).success, false)
  assert.equal(computerTerminalVariants.safeParse({ ...write, submit: undefined }).success, false, 'Enter is always explicit')
  // Enter counts toward the limit, is added once, and can be sent on its own.
  assert.equal(computerTerminalVariants.safeParse({ ...write, text: 'x'.repeat(512) }).success, false)
  assert.equal(computerTerminalVariants.safeParse({ ...write, text: 'x'.repeat(512), submit: false }).success, true)
  assert.equal(computerTerminalVariants.safeParse({ ...write, text: '' }).success, true)
  assert.equal(computerTerminalVariants.safeParse({ ...write, text: '', submit: false }).success, false)
  assert.deepEqual(computerTerminalDriverArgs(write), { id: write.id, text: 'y\n', inputOffset: 0 })
  assert.equal(computerTerminalDriverArgs({ ...write, text: 'y\n' }).text, 'y\n')
  assert.equal(computerTerminalDriverArgs({ ...write, submit: false }).text, 'y')
  assert.deepEqual(computerTerminalDriverArgs({ action: 'read', id: write.id, waitMs: 5 }), { id: write.id, waitMs: 5 })
  assert.equal(computerToolRequiresApproval('computer_terminal', write), true)
  assert.equal(computerToolRequiresApproval('computer_terminal', { action: 'read', id: write.id }), false)
})
