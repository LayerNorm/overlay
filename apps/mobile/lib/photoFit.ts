/**
 * A message is saved as one record of at most 1 MB, photos included, so its photos share this much (as sent, in
 * characters). What is left is for its text.
 */
export const MESSAGE_PHOTO_BUDGET = 900_000

/** The most photos and files one message takes. */
export const MAX_ATTACHMENTS = 5

/** From sharp enough to read a page of text, down to what always fits when a message holds the most photos. */
export const PHOTO_SIZES = [
  { edge: 1568, quality: 0.72 },
  { edge: 1280, quality: 0.62 },
  { edge: 1024, quality: 0.55 },
  { edge: 800, quality: 0.5 },
  { edge: 640, quality: 0.4 },
  { edge: 480, quality: 0.3 },
] as const

/** The first size whose result is within `limit`; the smallest one if none is. */
export async function fitPhoto<T extends { dataUrl: string }>(
  limit: number,
  render: (size: (typeof PHOTO_SIZES)[number]) => Promise<T>,
): Promise<T> {
  let result = await render(PHOTO_SIZES[0])
  for (const size of PHOTO_SIZES.slice(1)) {
    if (result.dataUrl.length <= limit) break
    result = await render(size)
  }
  return result
}
