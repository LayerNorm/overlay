import { REPLY_PART_BYTES, REPLY_PART_IMAGE_BYTES } from './private-threads-limits.js'
import { jsonWithoutImages } from './private-threads-messages.js'
import { IMAGE_NOT_KEPT, SCREENSHOT_NOT_KEPT } from './private-threads-tools.js'
import type { PrivateUIMessage } from './private-threads-protocol.js'

const IMAGE_TOOLS = new Set(['tool-computer_screenshot', 'tool-computer_view_image', 'tool-computer_ui'])
const WINDOW_PICTURE_NOT_KEPT = 'You saw a picture of this window here. It was removed later to save space, so what you said about it then still stands. Take a new screenshot to see the window now.'

/**
 * Drops screenshots and viewed images from finished turns; the tool row keeps its size and the model is told to take a new one.
 * `keepLast` keeps the images of a turn that is continuing (an approval answered mid-turn).
 */
export function withoutToolImages(messages: PrivateUIMessage[], options: { keepLast: boolean }): PrivateUIMessage[] {
  return messages.map((message, index) => {
    if (message.role !== 'assistant' || (options.keepLast && index === messages.length - 1)) return message
    let changed = false
    const parts = message.parts.map((part) => {
      const output = (part as { type: string; output?: unknown }).output
      if (!IMAGE_TOOLS.has(part.type) || !output || typeof output !== 'object' || !('imageBase64' in output)) return part
      changed = true
      const { imageBase64: _image, ...rest } = output as Record<string, unknown>
      void _image
      // The model reads `text` first, so it has to say that the picture is gone.
      if (part.type === 'tool-computer_ui') return { ...part, output: { ...rest, text: WINDOW_PICTURE_NOT_KEPT } }
      return { ...part, output: { ...rest, message: part.type === 'tool-computer_screenshot' ? SCREENSHOT_NOT_KEPT : IMAGE_NOT_KEPT } }
    })
    return changed ? { ...message, parts } as PrivateUIMessage : message
  })
}

export function withoutImages(message: PrivateUIMessage): PrivateUIMessage {
  return withoutToolImages([message], { keepLast: false })[0]!
}

/** How big the open part of a reply is, and whether the next step belongs in a new one. */
export function partSize(parts: unknown) {
  let bytes = 0
  let images = 0
  const add = (content: unknown) => {
    bytes += Buffer.byteLength(jsonWithoutImages(content, (characters) => { images += characters }))
  }
  add(parts)
  return { add, full: () => bytes >= REPLY_PART_BYTES || images >= REPLY_PART_IMAGE_BYTES }
}
