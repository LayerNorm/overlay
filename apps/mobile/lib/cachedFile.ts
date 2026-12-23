import { File as CacheFile, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf', 'video/mp4': 'mp4', 'audio/mpeg': 'mp3',
}

/** Saves bytes under the file's own name, so previews and the share sheet recognise its type. */
export function writeCacheFile(id: string, name: string, bytes: string | Uint8Array): string {
  const target = new CacheFile(Paths.cache, `${id.replace(/[^a-zA-Z0-9_-]/g, '')}-${name.replace(/[^a-zA-Z0-9._-]/g, '_')}`)
  target.create({ overwrite: true })
  target.write(bytes)
  return target.uri
}

/** Downloads a message's own photo or file. Headers are only present for Overlay's own addresses. */
export async function cacheFileFromUrl(source: { uri: string; headers?: Record<string, string> }, name: string): Promise<string> {
  const response = await fetch(source.uri, source.headers ? { headers: source.headers } : undefined)
  if (!response.ok && !source.uri.startsWith('data:')) throw new Error('Could not download this file.')
  const type = response.headers.get('content-type')?.split(';')[0] ?? /^data:([^;,]+)/.exec(source.uri)?.[1] ?? ''
  const named = /\.[a-z0-9]{2,5}$/i.test(name) || !MIME_EXTENSIONS[type] ? name : `${name}.${MIME_EXTENSIONS[type]}`
  return writeCacheFile('item', named, new Uint8Array(await response.arrayBuffer()))
}

export async function shareCachedFile(uri: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('File sharing is unavailable on this device.')
  await Sharing.shareAsync(uri)
}
