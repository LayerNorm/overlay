import { z } from 'zod/v3'

/**
 * Reading, editing and viewing files on a computer, shared by Overlay's cloud harness and private threads in the
 * Agent Host. Nothing here touches a file system: each runtime passes a `ComputerFileAccess`, and the last check
 * before a save happens on the computer itself.
 */

/** The largest text file an agent can edit, and the most text one read returns. */
export const COMPUTER_TEXT_MAX_BYTES = 256 * 1024
export const COMPUTER_IMAGE_MAX_BYTES = 512 * 1024
export const COMPUTER_IMAGE_MAX_SIDE = 8_000
export const COMPUTER_IMAGE_MAX_PIXELS = 40_000_000

/** A file's revision: the lowercase hex SHA-256 of all its bytes. */
export const computerFileRevisionSchema = z.string().regex(/^[0-9a-f]{64}$/, 'Use the revision exactly as computer_read_file returned it.')
const absolutePath = z.string().min(1).max(4096)
  .refine((value) => /^(\/|[A-Za-z]:[\\/])/.test(value) && !value.includes('\0'), 'Use an absolute path.')

export const computerReadFileFields = {
  path: z.string().min(1).max(4096).describe('Absolute path of the file to read'),
  startLine: z.number().int().min(1).optional().describe('First line to return, counting from 1'),
  lineCount: z.number().int().min(1).max(10_000).optional().describe('How many lines to return'),
}

export const computerEditFileFields = {
  path: absolutePath.describe('Absolute path of an existing text file'),
  expectedRevision: computerFileRevisionSchema.describe('The revision from computer_read_file, or from your last edit of this file'),
  edits: z.array(z.object({
    oldText: z.string().min(1).max(COMPUTER_TEXT_MAX_BYTES)
      .describe('Exact text to replace, including spaces and line breaks. It must appear once unless replaceAll is true.'),
    newText: z.string().max(COMPUTER_TEXT_MAX_BYTES).describe('Text to put in its place'),
    replaceAll: z.boolean().optional().describe('Replace every match'),
  }).strict()).min(1).max(50).describe('Matched against the file as it was read, and saved together or not at all'),
}

export const computerViewImageFields = {
  path: absolutePath.describe('Absolute path of a PNG, JPEG, WebP or GIF file'),
}

/** What the model is told about each tool. Each runtime adds which computer it means. */
export const COMPUTER_EDIT_FILE_DESCRIPTION =
  'Change part of an existing text file (up to 256KB) by replacing exact text. Read the file with computer_read_file first '
  + 'and pass its revision; each edit returns the new revision for the next one. If the file changed since you read it, nothing '
  + 'is saved: read it again. If a call is interrupted, read the file before repeating it. Afterwards, review the diff and run '
  + 'focused checks. Use computer_write_file to create files, and the shell to move or delete them.'
export const COMPUTER_VIEW_IMAGE_DESCRIPTION =
  'Look at an image file (PNG, JPEG, WebP or GIF, up to 512KB). If it is too large, make a smaller copy first. '
  + 'If you cannot see the image, say so and do not describe it.'

/** The bytes read from a file. The file is complete only when `bytes` holds all of its `totalBytes`. */
export type ComputerFileRead = { bytes: Uint8Array; totalBytes: number }

export interface ComputerFileAccess {
  /** Up to `maxBytes` from the start of the file, or null when there is no file. May return more. */
  read(path: string, maxBytes: number): Promise<ComputerFileRead | null>
  /** Saves `contents` only if the file still has `expectedRevision`; otherwise throws with code `stale_revision`. */
  replace(input: { path: string; contents: Uint8Array; expectedRevision: string }): Promise<void>
  sha256(bytes: Uint8Array): string
}

export type ComputerFileFailure = { success: false; code: string; error: string }

const failure = (code: string, error: string): ComputerFileFailure => ({ success: false, code, error })
const isComplete = (file: ComputerFileRead): boolean => file.bytes.length === file.totalBytes

/** Strict UTF-8 that keeps a byte order mark, so encoding the text again gives the same bytes. Null when it is not text. */
function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) } catch { return null }
}

/** Lines with their line endings, so joining them gives back the same text. */
function linesOf(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

function withoutFinalBreaks(text: string): string[] {
  return linesOf(text).map(line => line.endsWith('\n') ? line.slice(0, -1) : line)
}

/**
 * Lines added and removed between two versions, counted as a multiset difference. It matches a diff's counts for
 * ordinary edits; moved lines count as unchanged.
 */
export function lineChanges(before: string, after: string): { linesAdded: number; linesRemoved: number } {
  const remaining = new Map<string, number>()
  for (const line of withoutFinalBreaks(before)) remaining.set(line, (remaining.get(line) ?? 0) + 1)
  let linesAdded = 0
  for (const line of withoutFinalBreaks(after)) {
    const left = remaining.get(line) ?? 0
    if (left > 0) remaining.set(line, left - 1)
    else linesAdded++
  }
  let linesRemoved = 0
  for (const left of remaining.values()) linesRemoved += left
  return { linesAdded, linesRemoved }
}

/**
 * Finds a range of lines in UTF-8 bytes without decoding them, so a large file costs no extra memory. The byte for
 * `\n` never appears inside another character.
 */
function findLines(bytes: Uint8Array, first: number, count: number): { start: number; end: number; selected: number; total: number } {
  const last = first + count - 1
  let total = 0
  let start = bytes.length
  let end = bytes.length
  for (let position = 0; position < bytes.length;) {
    total++
    if (total === first) start = position
    const lineBreak = bytes.indexOf(10, position)
    position = lineBreak < 0 ? bytes.length : lineBreak + 1
    if (total === last) end = position
  }
  return { start, end, selected: Math.max(0, Math.min(total, last) - first + 1), total }
}

/** At most `COMPUTER_TEXT_MAX_BYTES` of text. Invalid bytes become replacement characters, which take more space. */
function decodeLimited(bytes: Uint8Array): { contents: string; cut: boolean } {
  const decode = (part: Uint8Array, cut: boolean) =>
    // `stream` leaves out a character that the limit cuts in half.
    new TextDecoder('utf-8', { ignoreBOM: true }).decode(part, { stream: cut })
  const cut = bytes.length > COMPUTER_TEXT_MAX_BYTES
  const contents = decode(bytes.subarray(0, COMPUTER_TEXT_MAX_BYTES), cut)
  const encoded = new TextEncoder().encode(contents)
  return encoded.length > COMPUTER_TEXT_MAX_BYTES
    ? { contents: decode(encoded.subarray(0, COMPUTER_TEXT_MAX_BYTES), true), cut: true }
    : { contents, cut }
}

/** Reads a file or some of its lines. Only the part that is returned is decoded, because a cloud file can be very large. */
export async function readComputerTextFile(
  access: Pick<ComputerFileAccess, 'read' | 'sha256'>,
  input: { path: string; startLine?: number; lineCount?: number },
) {
  const file = await access.read(input.path, COMPUTER_TEXT_MAX_BYTES)
  if (!file) return failure('not_found', `No file at ${input.path}`)
  const complete = isComplete(file)
  // Only a complete, valid text file gets a revision, because only that can be edited without losing part of it.
  const revision = complete && file.totalBytes <= COMPUTER_TEXT_MAX_BYTES && decodeText(file.bytes) !== null
    ? access.sha256(file.bytes) : undefined
  const ranged = input.startLine !== undefined || input.lineCount !== undefined
  const startLine = input.startLine ?? 1
  const lines = findLines(file.bytes, startLine, input.lineCount ?? Infinity)
  if (ranged && lines.selected === 0 && !(startLine === 1 && complete)) {
    return failure('line_out_of_range', complete
      ? `${input.path} has ${lines.total} lines.`
      : `Line ${startLine} is past the part of this file that can be read here. Use a shell command to read it.`)
  }
  const { contents, cut } = decodeLimited(file.bytes.subarray(lines.start, lines.end))
  return {
    success: true as const,
    path: input.path,
    contents,
    bytes: file.totalBytes,
    // In a partial read, a range is whole unless it reaches the end of what was read.
    truncated: cut || (!complete && (!ranged || startLine - 1 + lines.selected >= lines.total)),
    ...(ranged || complete ? { startLine } : {}),
    ...((ranged || complete) && !cut ? { endLine: startLine + lines.selected - 1 } : {}),
    ...(complete ? { totalLines: lines.total } : {}),
    ...(revision ? { revision } : {}),
  }
}

export type ComputerFileEdit = { oldText: string; newText: string; replaceAll?: boolean }

/** Applies every edit to the original text, or none of them. */
export function applyComputerFileEdits(
  text: string,
  edits: readonly ComputerFileEdit[],
): { success: true; text: string } | ComputerFileFailure {
  const changes: Array<{ start: number; end: number; newText: string }> = []
  for (const [index, edit] of edits.entries()) {
    const label = `Edit ${index + 1}`
    if (edit.oldText === edit.newText) return failure('no_change', `${label} would not change anything.`)
    // A lone surrogate would be saved as a replacement character, and a NUL would make the file unreadable as text.
    if (edit.newText.includes('\0') || /[\uD800-\uDFFF]/u.test(edit.newText)) {
      return failure('not_text', `${label} has characters that cannot be saved as text.`)
    }
    const first = edit.oldText ? text.indexOf(edit.oldText) : -1
    if (first < 0) {
      return failure('text_not_found', text.includes('\r\n') && /(^|[^\r])\n/.test(edit.oldText)
        ? `${label}: oldText was not found. This file uses Windows line endings (\\r\\n), so oldText and newText need them too.`
        : `${label}: oldText was not found. Read the file again and copy the text exactly.`)
    }
    if (!edit.replaceAll && text.indexOf(edit.oldText, first + 1) >= 0) {
      return failure('text_not_unique', `${label}: oldText appears more than once. Include more of the text around it, or set replaceAll.`)
    }
    for (let start = first; start >= 0; start = edit.replaceAll ? text.indexOf(edit.oldText, start + edit.oldText.length) : -1) {
      changes.push({ start, end: start + edit.oldText.length, newText: edit.newText })
    }
  }
  changes.sort((left, right) => left.start - right.start)
  const parts: string[] = []
  let position = 0
  for (const change of changes) {
    if (change.start < position) return failure('overlapping_edits', 'Two edits change the same text. Combine them into one.')
    parts.push(text.slice(position, change.start), change.newText)
    position = change.end
  }
  parts.push(text.slice(position))
  const result = parts.join('')
  if (result === text) return failure('no_change', 'These edits would leave the file as it is.')
  return { success: true, text: result }
}

const staleRevision = (path: string) =>
  failure('stale_revision', `${path} changed since you read it, so nothing was saved. Read it again, check whether your edit is already there, and use the new revision.`)

export async function editComputerTextFile(
  access: ComputerFileAccess,
  input: { path: string; expectedRevision: string; edits: readonly ComputerFileEdit[] },
) {
  const file = await access.read(input.path, COMPUTER_TEXT_MAX_BYTES)
  if (!file) return failure('not_found', `No file at ${input.path}. Use computer_write_file to create it.`)
  if (!isComplete(file) || file.totalBytes > COMPUTER_TEXT_MAX_BYTES) {
    return failure('file_too_large', `${input.path} is larger than 256KB. Edit it with a script instead.`)
  }
  if (access.sha256(file.bytes) !== input.expectedRevision) return staleRevision(input.path)
  const before = decodeText(file.bytes)
  if (before === null) return failure('not_text', `${input.path} is not a UTF-8 text file.`)
  const edited = applyComputerFileEdits(before, input.edits)
  if (!edited.success) return edited
  const contents = new TextEncoder().encode(edited.text)
  if (contents.length > COMPUTER_TEXT_MAX_BYTES) {
    return failure('file_too_large', 'The edited file would be larger than 256KB, so nothing was saved.')
  }
  try {
    await access.replace({ path: input.path, contents, expectedRevision: input.expectedRevision })
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'stale_revision') return staleRevision(input.path)
    throw error
  }
  return {
    success: true as const,
    path: input.path,
    bytes: contents.length,
    revision: access.sha256(contents),
    created: false as const,
    ...lineChanges(before, edited.text),
  }
}

export type ComputerImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
type ImageInfo = { mediaType: ComputerImageType; width: number; height: number }

const ascii = (bytes: Uint8Array, start: number, text: string): boolean =>
  bytes.length >= start + text.length && [...text].every((character, index) => bytes[start + index] === character.charCodeAt(0))

function pngInfo(bytes: Uint8Array, view: DataView): ImageInfo | null {
  if (bytes.length < 33 || !ascii(bytes, 12, 'IHDR')) return null
  const size = { width: view.getUint32(16), height: view.getUint32(20) }
  for (let at = 8, hasData = false; at + 12 <= bytes.length;) {
    if (ascii(bytes, at + 4, 'IEND')) return hasData ? { mediaType: 'image/png', ...size } : null
    if (ascii(bytes, at + 4, 'IDAT')) hasData = true
    at += 12 + view.getUint32(at)
  }
  return null
}

function jpegInfo(bytes: Uint8Array, view: DataView): ImageInfo | null {
  let size: { width: number; height: number } | null = null
  for (let at = 2; at + 4 <= bytes.length;) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]!
    if (marker === 0xff) { at++; continue }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue }
    if (marker === 0xd9) return null
    const length = view.getUint16(at + 2)
    if (length < 2 || at + 2 + length > bytes.length) return null
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 8) return null
      size = { width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
    }
    at += 2 + length
    if (marker !== 0xda) continue
    // Image data follows the scan header; a cut-off file never reaches its end marker.
    for (let end = at; end + 1 < bytes.length; end++) {
      if (bytes[end] === 0xff && bytes[end + 1] === 0xd9) return size ? { mediaType: 'image/jpeg', ...size } : null
    }
    return null
  }
  return null
}

function webpInfo(bytes: Uint8Array, view: DataView): ImageInfo | null {
  if (bytes.length < 30 || view.getUint32(4, true) + 8 > bytes.length || 20 + view.getUint32(16, true) > bytes.length) return null
  const uint24 = (at: number) => bytes[at]! | (bytes[at + 1]! << 8) | (bytes[at + 2]! << 16)
  if (ascii(bytes, 12, 'VP8X')) return { mediaType: 'image/webp', width: uint24(24) + 1, height: uint24(27) + 1 }
  if (ascii(bytes, 12, 'VP8L') && bytes[20] === 0x2f) {
    const bits = view.getUint32(21, true)
    return { mediaType: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  if (ascii(bytes, 12, 'VP8 ') && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return { mediaType: 'image/webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  }
  return null
}

/**
 * The type and size of an image, from its contents rather than its name. Null when it isn't a supported image or its
 * structure is cut off. This checks the file's structure and doesn't decode the pixels.
 */
export function computerImageInfo(bytes: Uint8Array): ImageInfo | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let info: ImageInfo | null = null
  if (bytes[0] === 0x89 && ascii(bytes, 1, 'PNG\r\n\x1a\n')) info = pngInfo(bytes, view)
  else if (bytes[0] === 0xff && bytes[1] === 0xd8) info = jpegInfo(bytes, view)
  else if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) info = webpInfo(bytes, view)
  else if ((ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) && bytes.length > 13 && bytes[bytes.length - 1] === 0x3b) {
    info = { mediaType: 'image/gif', width: view.getUint16(6, true), height: view.getUint16(8, true) }
  }
  return info && info.width > 0 && info.height > 0 ? info : null
}

export async function viewComputerImageFile(
  access: Pick<ComputerFileAccess, 'read'>,
  input: { path: string },
) {
  const file = await access.read(input.path, COMPUTER_IMAGE_MAX_BYTES)
  if (!file) return failure('not_found', `No file at ${input.path}`)
  if (!isComplete(file) || file.totalBytes > COMPUTER_IMAGE_MAX_BYTES) {
    return failure('file_too_large', `${input.path} is larger than 512KB. Make a smaller copy and view that.`)
  }
  const info = computerImageInfo(file.bytes)
  if (!info) return failure('not_image', `${input.path} is not a complete PNG, JPEG, WebP or GIF image.`)
  if (info.width > COMPUTER_IMAGE_MAX_SIDE || info.height > COMPUTER_IMAGE_MAX_SIDE || info.width * info.height > COMPUTER_IMAGE_MAX_PIXELS) {
    return failure('image_too_large', `${input.path} is ${info.width} by ${info.height} pixels, which is too large. Make a smaller copy and view that.`)
  }
  return { success: true as const, path: input.path, bytes: file.totalBytes, ...info, image: file.bytes }
}
