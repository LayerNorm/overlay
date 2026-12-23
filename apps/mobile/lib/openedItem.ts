/** A picture or file a message carries itself. Kept here because a photo is far too long to be part of a route. */
export type OpenedItem = { url: string; name: string; mimeType?: string }

const opened = new Map<string, OpenedItem>()
let count = 0

/** Keeps the item for its page and returns the key that page is opened with. */
export function rememberItem(item: OpenedItem): string {
  const key = `item-${++count}`
  opened.set(key, item)
  // Only the page on screen, and one behind it, can need theirs.
  for (const old of [...opened.keys()].slice(0, -2)) opened.delete(old)
  return key
}

export const openedItem = (key: string | undefined): OpenedItem | undefined => (key ? opened.get(key) : undefined)
