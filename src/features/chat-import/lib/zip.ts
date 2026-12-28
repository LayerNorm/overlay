/**
 * Reads files out of a .zip without loading it: the list of files is at the end, and each file is a slice that the
 * browser's own decompressor streams. Exports can be several gigabytes, so nothing here holds the whole archive.
 */
export type ZipEntry = { name: string; size: number; stream(): Promise<ReadableStream<Uint8Array>> }

export class DamagedZipError extends Error {}

const END = 0x06054b50, END64_LOCATOR = 0x07064b50, END64 = 0x06064b50, DIRECTORY = 0x02014b50, LOCAL = 0x04034b50
/** The end record, its longest comment, and the locator before it. */
const TAIL = 22 + 65_535 + 20
const UNKNOWN = 0xffffffff
const MAX_DIRECTORY = 256 * 1024 * 1024

async function view(blob: Blob, from: number, to: number): Promise<DataView> {
  if (from < 0 || to > blob.size || to < from) throw new DamagedZipError('out of range')
  return new DataView(await blob.slice(from, to).arrayBuffer())
}

export async function isZip(blob: Blob): Promise<boolean> {
  if (blob.size < 22) return false
  const magic = (await view(blob, 0, 4)).getUint32(0, true)
  return magic === LOCAL || magic === END
}

async function directoryPlace(blob: Blob): Promise<{ offset: number; size: number }> {
  const start = Math.max(0, blob.size - TAIL)
  const tail = await view(blob, start, blob.size)
  let end = tail.byteLength - 22
  while (end >= 0 && tail.getUint32(end, true) !== END) end--
  if (end < 0) throw new DamagedZipError('no end record')
  const size = tail.getUint32(end + 12, true), offset = tail.getUint32(end + 16, true)
  if (size !== UNKNOWN && offset !== UNKNOWN) return { offset, size }
  if (end < 20 || tail.getUint32(end - 20, true) !== END64_LOCATOR) throw new DamagedZipError('no zip64 locator')
  const at = Number(tail.getBigUint64(end - 20 + 8, true))
  const record = await view(blob, at, at + 56)
  if (record.getUint32(0, true) !== END64) throw new DamagedZipError('no zip64 record')
  return { size: Number(record.getBigUint64(40, true)), offset: Number(record.getBigUint64(48, true)) }
}

export async function readZip(blob: Blob): Promise<ZipEntry[]> {
  const { offset, size } = await directoryPlace(blob)
  if (size > MAX_DIRECTORY) throw new DamagedZipError('file list too large')
  const directory = await view(blob, offset, offset + size)
  const entries: ZipEntry[] = []
  let at = 0
  while (at + 46 <= directory.byteLength) {
    if (directory.getUint32(at, true) !== DIRECTORY) throw new DamagedZipError('bad file list')
    const flags = directory.getUint16(at + 8, true), method = directory.getUint16(at + 10, true)
    let packed = directory.getUint32(at + 20, true), unpacked = directory.getUint32(at + 24, true)
    const nameLength = directory.getUint16(at + 28, true), extraLength = directory.getUint16(at + 30, true)
    const commentLength = directory.getUint16(at + 32, true)
    let local = directory.getUint32(at + 42, true)
    if (at + 46 + nameLength + extraLength > directory.byteLength) throw new DamagedZipError('bad file list')
    const name = new TextDecoder().decode(new Uint8Array(directory.buffer, directory.byteOffset + at + 46, nameLength))
    // Large files keep their real sizes in an extra field, in this order and only when needed.
    let extra = at + 46 + nameLength
    const extraEnd = extra + extraLength
    while (extra + 4 <= extraEnd) {
      const id = directory.getUint16(extra, true), length = directory.getUint16(extra + 2, true)
      if (id === 1) {
        let field = extra + 4
        const next = () => {
          if (field + 8 > extraEnd) throw new DamagedZipError('bad zip64 field')
          const value = Number(directory.getBigUint64(field, true))
          field += 8
          return value
        }
        if (unpacked === UNKNOWN) unpacked = next()
        if (packed === UNKNOWN) packed = next()
        if (local === UNKNOWN) local = next()
      }
      extra += 4 + length
    }
    at = extraEnd + commentLength
    if (name.endsWith('/')) continue
    entries.push({
      name, size: unpacked,
      stream: async () => {
        if (flags & 1) throw new DamagedZipError('locked')
        if (method !== 0 && method !== 8) throw new DamagedZipError('unknown compression')
        const header = await view(blob, local, local + 30)
        if (header.getUint32(0, true) !== LOCAL) throw new DamagedZipError('bad file header')
        const from = local + 30 + header.getUint16(26, true) + header.getUint16(28, true)
        if (from + packed > blob.size) throw new DamagedZipError('cut short')
        const raw = blob.slice(from, from + packed).stream()
        return method === 0 ? raw : raw.pipeThrough(new DecompressionStream('deflate-raw') as ReadableWritablePair<Uint8Array, Uint8Array<ArrayBuffer>>)
      },
    })
  }
  return entries
}
