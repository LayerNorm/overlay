import type { ChatTranscriptExchangeView, ChatTranscriptView } from '@overlay/chat-core'

/** A picture in the transcript. The page only ever gets its key; the address behind it stays in the native app. */
export interface NativeTranscriptPicture {
  exchangeId: string
  key: string
  label: string
  place: 'user' | 'response'
  /** Which response shows it, when `place` is `response`. */
  responseId?: string
}

export interface NativeTranscriptPictureRequest {
  exchangeId: string
  key: string
}

export interface TranscriptPictureSource {
  url: string
  name: string
}

const MAX_PICTURES_PER_EXCHANGE = 40

function isPicture(mediaType: unknown, url: string): boolean {
  if (typeof mediaType === 'string' && mediaType) return mediaType.startsWith('image/')
  return /^data:image\//.test(url) || /\.(?:png|jpe?g|webp|gif|heic|avif)(?:[?#]|$)/i.test(url)
}

function entries(exchange: ChatTranscriptExchangeView): Array<NativeTranscriptPicture & TranscriptPictureSource> {
  const found: Array<NativeTranscriptPicture & TranscriptPictureSource> = []
  const images = Array.isArray(exchange?.user?.images) ? exchange.user.images : []
  images.forEach((image, index) => {
    if (typeof image?.url !== 'string' || !image.url) return
    found.push({ exchangeId: exchange.id, key: `user-${index}`, place: 'user', label: 'Photo', url: image.url, name: image.name || 'Photo' })
  })
  const responses = Array.isArray(exchange?.responses) ? exchange.responses : []
  responses.forEach((response, responseIndex) => {
    let index = 0
    for (const block of Array.isArray(response?.blocks) ? response.blocks : []) {
      if (block?.kind !== 'file' || typeof block.url !== 'string' || !block.url || !isPicture(block.mediaType, block.url)) continue
      found.push({
        exchangeId: exchange.id, key: `response-${responseIndex}-${index++}`, place: 'response', responseId: response.id,
        label: 'Generated image', url: block.url, name: 'Image',
      })
    }
  })
  return found.slice(0, MAX_PICTURES_PER_EXCHANGE)
}

/** The pictures a page shows for one exchange, without their addresses. */
export function transcriptPictures(exchange: ChatTranscriptExchangeView): NativeTranscriptPicture[] {
  return entries(exchange).map(({ exchangeId, key, label, place, responseId }) => ({
    exchangeId, key, label, place, ...(responseId ? { responseId } : {}),
  }))
}

export function isTranscriptPictureBlock(block: { kind?: unknown; url?: unknown; mediaType?: unknown } | null | undefined): boolean {
  return block?.kind === 'file' && typeof block.url === 'string' && Boolean(block.url) && isPicture(block.mediaType, block.url)
}

/** Finds the picture a page asked for, and only among the exchanges on screen here. */
export function findTranscriptPicture(view: ChatTranscriptView, request: unknown): TranscriptPictureSource | null {
  const { exchangeId, key } = (request && typeof request === 'object' ? request : {}) as Partial<NativeTranscriptPictureRequest>
  if (typeof exchangeId !== 'string' || typeof key !== 'string') return null
  const exchange = view.exchanges.find((item) => item.id === exchangeId)
  const found = exchange ? entries(exchange).find((item) => item.key === key) : undefined
  return found ? { url: found.url, name: found.name } : null
}
