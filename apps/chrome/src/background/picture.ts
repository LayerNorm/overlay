import type { ShotView } from '../page/actions'

/** Models shrink anything larger themselves, and then read positions in their smaller copy. */
const MAX_EDGE = 1_568
/** In base64, so the whole answer stays under `MAX_LOCAL_TOOL_RESULT_BYTES`. */
const MAX_LENGTH = 640 * 1024

export function base64(bytes: Uint8Array): string {
  let binary = ''
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000))
  return btoa(binary)
}

/** How large the picture is against the page. One picture pixel is one page pixel unless the window is very large. */
export const pictureScale = (view: Pick<ShotView, 'width' | 'height'>) => Math.min(1, MAX_EDGE / Math.max(view.width, view.height))

/** Scales Chrome's capture to the page's own pixels (it is larger on sharp screens), small enough to send. */
export async function takePicture(dataUrl: string, view: ShotView): Promise<{ scale: number; width: number; height: number; imageBase64: string }> {
  const scale = pictureScale(view)
  const width = Math.round(view.width * scale)
  const height = Math.round(view.height * scale)
  const source = await createImageBitmap(await (await fetch(dataUrl)).blob())
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, width, height)
  source.close()
  let imageBase64 = ''
  for (const quality of [0.85, 0.7, 0.5, 0.3]) {
    imageBase64 = base64(new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer()))
    if (imageBase64.length <= MAX_LENGTH) break
  }
  return { scale, width, height, imageBase64 }
}
