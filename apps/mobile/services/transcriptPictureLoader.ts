import { File as CacheFile } from 'expo-file-system'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { writeCacheFile } from '../lib/cachedFile'
import { appRequest } from './appApi'
import { AUTH_BASE_URL } from './appConfig'

/** Sharp at full width on an iPad, and small enough to hand to the transcript page quickly. */
const PREVIEW_EDGE = 1400
/** A picture already this small goes to the page as it is. */
const MAX_INLINE_CHARS = 1_300_000
const MAX_KEPT = 24

/** Full pictures are large in memory, so only a few are prepared at once. */
const MAX_AT_ONCE = 2

let running = 0
const queue: Array<() => void> = []
const loaded = new Map<string, Promise<string>>()
let loadedFor: string | null = null

async function download(url: string, workspaceId: string, userId: string): Promise<string> {
  const target = new URL(url, AUTH_BASE_URL)
  // Only Overlay's own files are asked for with the session; it never goes to another site.
  const own = target.origin === new URL(AUTH_BASE_URL).origin && target.pathname.startsWith('/api/v1/files/')
  if (!own && target.protocol !== 'https:') throw new Error('This picture can’t be shown.')
  const response = own
    ? await appRequest(`${target.pathname}${target.search}`, { workspaceId, forUserId: userId })
    : await fetch(target.href)
  if (!response.ok) throw new Error('Could not load this picture.')
  const name = `picture-${Date.now()}-${Math.random().toString(36).slice(2)}`
  return writeCacheFile('transcript', name, new Uint8Array(await response.arrayBuffer()))
}

async function prepare(url: string, workspaceId: string, userId: string): Promise<string> {
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,/.test(url) && url.length <= MAX_INLINE_CHARS) return url
  if (/^(?:data:image\/|file:)/.test(url)) return preview(url)
  const uri = await download(url, workspaceId, userId)
  try {
    return await preview(uri)
  } finally {
    // The preview is all that's shown; the full picture would only fill the device.
    try { new CacheFile(uri).delete() } catch { /* iOS clears the cache folder itself. */ }
  }
}

async function preview(uri: string): Promise<string> {
  const original = await ImageManipulator.manipulate(uri).renderAsync()
  const context = ImageManipulator.manipulate(uri)
  if (Math.max(original.width, original.height) > PREVIEW_EDGE) {
    context.resize(original.width >= original.height ? { width: PREVIEW_EDGE } : { height: PREVIEW_EDGE })
  }
  // WebP keeps transparent backgrounds, which JPEG would turn black.
  const saved = await (await context.renderAsync()).saveAsync({ base64: true, compress: 0.8, format: SaveFormat.WEBP })
  if (!saved.base64) throw new Error('Could not load this picture.')
  return `data:image/webp;base64,${saved.base64}`
}

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_AT_ONCE) await new Promise<void>((resolve) => queue.push(resolve))
  else running += 1
  try {
    return await work()
  } finally {
    // The next one takes over this place.
    const next = queue.shift()
    if (next) next()
    else running -= 1
  }
}

/**
 * A picture ready to draw in the transcript. Kept, so scrolling back or reopening a chat doesn't download it again.
 * Only for the account that loaded it: another one signing in on this device must pass the server's own check.
 */
export function loadTranscriptPicture(url: string, workspaceId: string, userId: string): Promise<string> {
  if (loadedFor !== userId) {
    loaded.clear()
    loadedFor = userId
  }
  const key = `${userId}\n${workspaceId}\n${url}`
  const known = loaded.get(key)
  if (known) return known
  const pending = inTurn(() => prepare(url, workspaceId, userId))
  loaded.set(key, pending)
  pending.catch(() => { if (loaded.get(key) === pending) loaded.delete(key) })
  for (const old of [...loaded.keys()].slice(0, -MAX_KEPT)) loaded.delete(old)
  return pending
}
