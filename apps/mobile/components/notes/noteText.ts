import katex from 'katex'
import { editorHtmlToNoteMarkdown, noteMarkdownToEditorHtml, parseNoteMarkdown, serializeNoteMarkdown } from '@overlay/app-core/note-markdown'

type Tree = ReturnType<typeof parseNoteMarkdown>
type AnyNode = { type: string; value?: string; url?: string; alt?: string | null; spread?: boolean | null; children?: AnyNode[] }

/** A note as the editor holds it: its HTML, and the blocks the editor shows but can't change. */
export type EditorNote = { html: string; token: string; blocks: string[] }

export type BlockColors = { foreground: string; muted: string; border: string; surface: string }

/** Blocks the phone's editor has no way to edit. It shows a drawing of them and their Markdown goes back untouched. */
const KEPT = new Set(['table', 'code', 'thematicBreak', 'math', 'html'])

const HOLDS_BLOCKS = new Set(['root', 'list', 'listItem', 'blockquote'])

/** Loose lists and line breaks inside a paragraph look the same on the page, and the editor keeps neither. */
function tighten(node: AnyNode): void {
  if (node.type === 'list' || node.type === 'listItem') node.spread = false
  if (node.type === 'text' || node.type === 'inlineCode') node.value = node.value?.replace(/[ \t]*\n[ \t]*/g, ' ')
  node.children?.forEach(tighten)
}

const PHOTO = /(data:image\/[\w.+-]+;base64,)([A-Za-z0-9+/=]{200,})/g
const PHOTO_NAME = 'SetAsidePhoto'

/**
 * A photo is a few hundred thousand letters inside the note, and converting them one by one froze the page for seconds.
 * So the conversion sees a short name in place of each, and `back` puts the photos in again.
 */
function setPhotosAside(text: string): { text: string; back: (converted: string) => string } {
  if (text.includes(PHOTO_NAME)) return { text, back: (converted) => converted }
  const photos: string[] = []
  const short = text.replace(PHOTO, (_, start: string, photo: string) => `${start}${PHOTO_NAME}${photos.push(photo) - 1}Z`)
  return { text: short, back: (converted) => photos.length ? converted.replace(/SetAsidePhoto(\d+)Z/g, (name, at: string) => photos[Number(at)] ?? name) : converted }
}

function tidy(markdown: string): string {
  const tree = parseNoteMarkdown(markdown)
  tighten(tree as AnyNode)
  return serializeNoteMarkdown(tree)
}

/**
 * A note ready for the rich editor, or null when turning it into rich text would change more than how its Markdown is
 * written. Such a note is edited as plain text, so nothing in it can be lost.
 */
export function openInEditor(note: string, colors: BlockColors, token: string): EditorNote | null {
  try {
    const { text: markdown, back } = setPhotosAside(note)
    const tree = parseNoteMarkdown(markdown)
    const blocks: string[] = []
    const keep = (parent: AnyNode) => {
      if (!HOLDS_BLOCKS.has(parent.type)) return
      parent.children = parent.children?.map((block) => {
        keep(block)
        if (!KEPT.has(block.type)) return block
        const text = serializeNoteMarkdown({ type: 'root', children: [block as Tree['children'][number]] }).trim()
        blocks.push(text)
        return { type: 'paragraph', children: [{ type: 'image', url: drawBlock(block, text, colors), alt: `${token}-${blocks.length - 1}` }] }
      })
    }
    keep(tree as AnyNode)
    // Pictures are blocks in the editor, not words in a paragraph.
    const html = noteMarkdownToEditorHtml(serializeNoteMarkdown(tree)).replace(/<p>(<img [^>]*>)<\/p>/g, '$1')
    if (readEditor(html, { token, blocks }) !== tidy(markdown)) return null
    return { html: back(html), token, blocks: blocks.map(back) }
  } catch {
    return null
  }
}

/** What the editor holds as Markdown, with every kept block back in its place. */
export function readEditor(page: string, note: Pick<EditorNote, 'token' | 'blocks'>): string {
  const { text, back } = setPhotosAside(page)
  return back(readPage(text, note))
}

function readPage(html: string, { token, blocks }: Pick<EditorNote, 'token' | 'blocks'>): string {
  // The phone's web view rewrites a highlight's color as rgb(); the web editor writes it as it was chosen.
  const markdown = editorHtmlToNoteMarkdown(html.replace(/<mark data-color="([^"]+)" style="[^"]*">/g, '<mark data-color="$1" style="background-color: $1; color: inherit">'))
  if (!markdown.includes(token)) return markdown
  const tree = parseNoteMarkdown(markdown)
  const index = (node: AnyNode) => node.type === 'image' && node.alt?.startsWith(`${token}-`) ? Number(node.alt.slice(token.length + 1)) : -1
  const restore = (parent: AnyNode) => {
    parent.children = parent.children?.flatMap((child) => {
      const kept = child.children?.map(index).filter((at) => at >= 0) ?? []
      if (!kept.length) {
        restore(child)
        return [child]
      }
      const words = child.children!.filter((node) => index(node) < 0)
      const back = kept.flatMap((at) => parseNoteMarkdown(blocks[at] ?? '').children as AnyNode[])
      return words.some((node) => node.value?.trim() || node.children || node.url) ? [{ ...child, children: words }, ...back] : back
    })
  }
  restore(tree as AnyNode)
  tighten(tree as AnyNode)
  return serializeNoteMarkdown(tree)
}

/** The editor may drop something the conversion keeps, so what it shows is compared with what it was given. */
export function editorKept(html: string, note: EditorNote): boolean {
  try {
    return readEditor(html, note) === readEditor(note.html, note)
  } catch {
    return false
  }
}

/** A block the phone edits on a sheet of its own. */
export type NoteBlock =
  | { kind: 'table'; rows: string[][] }
  | { kind: 'math'; text: string }
  | { kind: 'code'; text: string; language: string }

const firstBlock = (markdown: string) => parseNoteMarkdown(markdown).children[0] as (AnyNode & { lang?: string | null }) | undefined
const cellText = (cell: AnyNode) => serializeNoteMarkdown({ type: 'root', children: [{ type: 'paragraph', children: cell.children ?? [] }] } as unknown as Tree).trim()

/** What a kept block holds, or null for one that can only be moved or taken out, like a line or a video. */
export function readBlock(markdown: string): NoteBlock | null {
  const block = firstBlock(markdown)
  if (block?.type === 'table') return { kind: 'table', rows: (block.children ?? []).map((row) => (row.children ?? []).map(cellText)) }
  if (block?.type === 'math') return { kind: 'math', text: block.value ?? '' }
  if (block?.type === 'code') return { kind: 'code', text: block.value ?? '', language: block.lang ?? '' }
  return null
}

/** The way each column of a table lines up, which the sheet doesn't show and must not lose. */
const alignment = (markdown: string | undefined): Array<string | null> => (markdown ? (firstBlock(markdown) as { align?: Array<string | null> } | undefined)?.align ?? [] : [])

/** A block as Markdown. `before` is what it was, for what can't be seen on the sheet. */
export function writeBlock(block: NoteBlock, before?: string): string {
  if (block.kind === 'math') return `$$\n${block.text.trim()}\n$$`
  if (block.kind === 'code') {
    // The fence has to be longer than any inside the code.
    const longest = Math.max(2, ...[...block.text.matchAll(/`+/g)].map((run) => run[0].length))
    const fence = '`'.repeat(longest + 1)
    return `${fence}${block.language.trim().split(/\s/)[0] ?? ''}\n${block.text}\n${fence}`
  }
  const columns = Math.max(1, ...block.rows.map((row) => row.length))
  const line = (cells: readonly string[]) => `| ${Array.from({ length: columns }, (_, at) => (cells[at] ?? '').replace(/\s*\n\s*/g, ' ').replace(/(?<!\\)\|/g, '\\|')).join(' | ')} |`
  const align = alignment(before)
  const rule = Array.from({ length: columns }, (_, at) => ({ left: ':---', right: '---:', center: ':---:' })[align[at] ?? ''] ?? '---')
  return [line(block.rows[0] ?? []), line(rule), ...block.rows.slice(1).map(line)].join('\n')
}

/**
 * Gives an open note one more kept block and returns its picture. The list only ever grows, and it is the same list for
 * everyone who holds the note, so a save on its way and an undo in the editor both still find the block they mean.
 */
export function keepBlock(note: EditorNote, markdown: string, colors: BlockColors): { src: string; alt: string } {
  const block = firstBlock(markdown)
  if (!block) throw new Error('Nothing to add.')
  const text = serializeNoteMarkdown({ type: 'root', children: [block as Tree['children'][number]] }).trim()
  note.blocks.push(text)
  return { src: drawBlock(block, text, colors), alt: `${note.token}-${note.blocks.length - 1}` }
}

/** The kept block a picture in the editor stands for. */
export function keptBlock(note: EditorNote, alt: string): string | undefined {
  return alt.startsWith(`${note.token}-`) ? note.blocks[Number(alt.slice(note.token.length + 1))] : undefined
}

const WIDTH = 354
const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const cut = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1)}…` : text)
const words = (node: AnyNode): string => node.value ?? node.alt ?? (node.children ?? []).map(words).join('')

/** An equation as the page will draw it, or null when it can't be read as one. */
function drawEquation(tex: string, colors: BlockColors): { height: number; inside: string } | null {
  let math: string | undefined
  try {
    math = /<math[\s\S]*<\/math>/.exec(katex.renderToString(tex, { output: 'mathml', displayMode: true }))?.[0].replace(/<annotation[\s\S]*?<\/annotation>/g, '')
  } catch {
    return null
  }
  if (!math) return null
  // A picture has to know its own size, which only the page could measure. Too tall leaves a little air.
  const height = 26 + tex.split(/\\\\/).reduce((sum, row) => sum + 26 + (/\\(?:[dt]?frac|binom|sum|int|prod|lim)/.test(row) ? 28 : 0), 0)
  const signs = Math.max(...tex.split(/\\\\/).map((row) => row.replace(/\\(?:begin|end)\{[^}]*\}/g, '').replace(/\\[a-zA-Z]+/g, 'x').replace(/[{}^_&\s]/g, '').length))
  const size = Math.max(9, Math.min(19, Math.floor((WIDTH - 16) / (signs * 0.62))))
  return { height, inside: `<foreignObject width="${WIDTH}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;align-items:center;justify-content:center;width:${WIDTH}px;height:${height}px;font-size:${size}px;color:${colors.foreground}">${math}</div></foreignObject>` }
}

/** A picture of a block, as wide as the page. */
function drawBlock(block: AnyNode, text: string, colors: BlockColors): string {
  const label = (x: number, y: number, value: string, more = '') => `<text x="${x}" y="${y}" fill="${colors.foreground}" ${more}>${xml(value)}</text>`
  let height = 25
  let inside: string
  const equation = block.type === 'math' ? drawEquation(block.value ?? '', colors) : null
  if (equation) {
    height = equation.height
    inside = equation.inside
  } else if (block.type === 'thematicBreak') {
    inside = `<rect y="12" width="${WIDTH}" height="1" fill="${colors.border}"/>`
  } else if (block.type === 'table') {
    const rows = (block.children ?? []).map((row) => (row.children ?? []).map(words))
    const columns = Math.max(1, ...rows.map((row) => row.length))
    const cell = WIDTH / columns
    const line = 38
    height = rows.length * line
    inside = `<rect width="${WIDTH}" height="${Math.min(line, height)}" fill="${colors.surface}"/>` + rows.map((row, at) =>
      row.map((value, column) => label(column * cell + 10, at * line + 24, cut(value, Math.max(2, Math.floor((cell - 16) / 7.2))), at ? '' : 'font-weight="600"')).join('')
      + (at ? `<rect y="${at * line}" width="${WIDTH}" height="1" fill="${colors.border}"/>` : '')).join('')
      + `<rect x=".5" y=".5" width="${WIDTH - 1}" height="${height - 1}" rx="13.5" fill="none" stroke="${colors.border}"/>`
  } else {
    const lines = (block.type === 'html' && /<iframe/i.test(text) ? 'Video' : block.value ?? text).replace(/\t/g, '  ').split('\n')
    height = lines.length * 20 + 24
    inside = `<rect width="${WIDTH}" height="${height}" rx="12" fill="${colors.surface}"/>`
      + lines.map((value, at) => label(14, 27 + at * 20, cut(value, 40), 'font-family="Menlo, monospace" font-size="13" xml:space="preserve"')).join('')
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="-apple-system, sans-serif" font-size="14">${inside}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg).replace(/[()']/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`
}
