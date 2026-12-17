import 'server-only'
import { generatePresignedDownloadUrl, deleteObject, uploadBuffer } from '@/server/storage/object-store'
import { checkGlobalR2Budget } from '@/server/storage/r2-budget'
import { logger } from '@/server/observability/logger'
import sharp from 'sharp'
import { fileService } from '@/server/files/http'
import { getBaseUrl } from '@/server/web/app-url'
import { internalFileIdFromHref } from '@/shared/files/internal-file-link'

const MAX_BYTES = 20 * 1024 * 1024
const MAX_PIXELS = 40_000_000

type Reference = { image: string } | { error: string; message: string }

const unreadable = {
  error: 'reference_unavailable',
  message: 'Could not read the image in this workspace. Check file access or attach the image again before retrying.',
}
const invalid = {
  error: 'reference_invalid',
  message: 'Use a valid PNG, JPEG, WebP, GIF or AVIF image up to 20 MB and 40 megapixels.',
}

/** Only resolve local handles. Never fetch an arbitrary URL with server credentials. */
export async function resolveMediaImage(
  input: string, requestOrigin: string, userId: string, workspaceId: string,
): Promise<Reference> {
  const value = input.trim()
  let bytes: Uint8Array
  if (value.startsWith('data:')) {
    const match = /^data:image\/[a-z0-9.+-]+;base64,/i.exec(value)
    if (!match || value.length > MAX_BYTES * 4 / 3 + 128) return invalid
    bytes = Buffer.from(value.slice(match[0].length), 'base64')
  } else {
    const canonical = new URL(getBaseUrl()).origin
    const id = internalFileIdFromHref(value, requestOrigin) ?? internalFileIdFromHref(value, canonical)
    if (!id) {
      if (!URL.canParse(value)) return invalid
      const url = new URL(value)
      if (url.origin === requestOrigin || url.origin === canonical) return unreadable
      if (url.protocol !== 'https:' || url.username || url.password) return invalid
      return { image: url.href }
    }
    try {
      const file = await fileService.readFileBytes({ fileId: id, userId, workspaceId, maximumBytes: MAX_BYTES })
      if (!file) return unreadable
      bytes = file
    } catch (_error) {
      return unreadable
    }
  }
  if (!bytes.length || bytes.length > MAX_BYTES) return invalid
  try {
    const source = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
    const { format, compression } = await source.metadata()
    const mime = format === 'heif' && compression === 'av1' ? 'avif' : format
    if (!['png', 'jpeg', 'webp', 'gif', 'avif'].includes(mime)) return invalid
    // Decode a thumbnail to reject broken payloads. Preserve the original pixels for the provider.
    await source.resize(1, 1).raw().toBuffer()
    return { image: `data:image/${mime};base64,${Buffer.from(bytes).toString('base64')}` }
  } catch (_error) {
    return invalid
  }
}

/** URL-only video providers need a GET grant to one immutable, temporary copy. */
export async function stageVideoImage(image: string | undefined) {
  if (!image?.startsWith('data:')) return { url: image }
  const comma = image.indexOf(',')
  const mime = image.slice(5, image.indexOf(';'))
  const bytes = Buffer.from(image.slice(comma + 1), 'base64')
  const key = `media-inputs/${crypto.randomUUID()}.${mime.slice(6)}`
  const cleanup = async () => {
    try {
      await deleteObject(key)
    } catch (_error) {
      logger.warn('[media] Temporary reference cleanup failed', { key })
    }
  }
  try {
    await checkGlobalR2Budget(bytes.length)
    await uploadBuffer(key, bytes, mime)
    const url = await generatePresignedDownloadUrl(key)
    if (new URL(url).protocol !== 'https:') throw new Error('Secure URL required')
    return { url, cleanup }
  } catch (_error) {
    await cleanup()
    throw new Error('Reference staging failed')
  }
}
