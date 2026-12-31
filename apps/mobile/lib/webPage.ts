/** Pages are written for white paper, and say so only when they want something else. */
export const PAGE_BACKGROUND = '#ffffff'

const VIEWPORT = /<meta\b[^>]*\bname\s*=\s*["']?viewport\b[^>]*>/i

/** Puts `tags` first in the page, after its doctype. */
export function withFirstTags(html: string, tags: string): string {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? ''
  return `${doctype || '<!doctype html>'}${tags}${html.slice(doctype.length)}`
}

/** A page that doesn't mention phones is otherwise laid out for a desktop and shrunk until it can't be read. */
export function fitPhone(html: string): string {
  return VIEWPORT.test(html) ? html : withFirstTags(html, '<meta name="viewport" content="width=device-width, initial-scale=1">')
}

/**
 * iPhones zoom in on a small text field and never zoom back, which pushes the rest of the page off the screen.
 * The viewport is where that zoom is turned off.
 */
export function withoutFieldZoom(html: string): string {
  return html.replace(VIEWPORT, (tag) =>
    /maximum-scale/i.test(tag) ? tag : tag.replace(/(\bcontent\s*=\s*)(["'])(.*?)\2/i, '$1$2$3, maximum-scale=1$2'))
}
