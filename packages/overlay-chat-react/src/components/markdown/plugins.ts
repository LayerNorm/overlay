import rehypeRaw from 'rehype-raw'
import rehypeSanitize,{ defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { createMathPlugin } from '@streamdown/math'
import type { Pluggable } from 'unified'

type MarkdownNode = {
  type: string
  value?: string
  url?: string
  children?: MarkdownNode[]
}

const FILE_CONTENT_PATH = String.raw`/api/v1/files/(?:[A-Za-z0-9._~!()*'-]|%[\da-fA-F]{2})+/content`
const fileContentHref = new RegExp(`^${FILE_CONTENT_PATH}$`)

export function isFileContentHref(value: string): boolean {
  return fileContentHref.test(value)
}

function remarkFileDownloadLinks() {
  return function transform(tree: MarkdownNode) {
    visit(tree)

    function visit(parent: MarkdownNode) {
      if (!parent.children || parent.type === 'link' || parent.type === 'linkReference') return
      for (let index = 0; index < parent.children.length; index++) {
        const node = parent.children[index]!
        if (node.type === 'inlineCode' && node.value && isFileContentHref(node.value)) {
          parent.children[index] = { type: 'link', url: node.value, children: [node] }
          continue
        }
        if (node.type !== 'text' || !node.value) {
          visit(node)
          continue
        }
        const replacements: MarkdownNode[] = []
        const pattern = new RegExp(`(^|[\\s(\\[])(${FILE_CONTENT_PATH})(?=$|[\\s).,!;:\\]])`, 'g')
        let end = 0
        for (const match of node.value.matchAll(pattern)) {
          const start = match.index + match[1]!.length
          const url = match[2]!
          if (start > end) replacements.push({ type: 'text', value: node.value.slice(end, start) })
          replacements.push({ type: 'link', url, children: [{ type: 'text', value: url }] })
          end = start + url.length
        }
        if (replacements.length === 0) continue
        if (end < node.value.length) replacements.push({ type: 'text', value: node.value.slice(end) })
        parent.children.splice(index, 1, ...replacements)
        index += replacements.length - 1
      }
    }
  }
}

const LOCAL_FILE_HREF = '#overlay-local-file-'

/** The path of a `file://` link on this computer, or null for any other link (including another host's files). */
export function localFilePathFromUrl(url: string): string | null {
  if (!/^file:/i.test(url)) return null
  try {
    const parsed = new URL(url)
    if (parsed.host && parsed.host !== 'localhost') return null
    const path = decodeURIComponent(parsed.pathname)
    // `file:///C:/Users/…` on Windows.
    if (/^\/[A-Za-z]:\//.test(path)) return path.slice(1)
    return path.startsWith('/') ? path : null
  } catch {
    return null
  }
}

/** The path a rewritten local file link points to (see `remarkLocalFileLinks`), or null. */
export function localFilePathFromHref(href: unknown): string | null {
  if (typeof href !== 'string' || !href.startsWith(LOCAL_FILE_HREF)) return null
  try {
    return decodeURIComponent(href.slice(LOCAL_FILE_HREF.length)) || null
  } catch {
    return null
  }
}

/**
 * A reply on this computer links to files it made there (`file:///Users/...`). The sanitizer drops `file:` hrefs, so
 * those links become in-page ones that keep the path; the desktop app opens them (`localFiles.open`).
 */
function remarkLocalFileLinks() {
  return function transform(tree: MarkdownNode) {
    visit(tree)
    function visit(node: MarkdownNode) {
      if (node.type === 'link' && typeof node.url === 'string') {
        const path = localFilePathFromUrl(node.url)
        if (path) node.url = `${LOCAL_FILE_HREF}${encodeURIComponent(path)}`
      }
      node.children?.forEach(visit)
    }
  }
}

const mdSanitizeSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'br', 'span'],
  attributes: {
    ...defaultSchema.attributes,
    br: [],
    // Only allow the precise span classes used for the streaming indicator and the
    // per-character fade-in wrappers. rehype-sanitize will drop any other class or
    // attribute, preventing abuse of arbitrary inline HTML.
    span: [
      ['className', 'overlay-stream-marker', 'md-char'],
      'aria-hidden',
    ],
  },
}

/** Streamdown pipeline: math comes from the plugin (remark-math + KaTeX), so it is not listed here. */
export const streamdownRemarkPlugins: Pluggable[] = [remarkGfm, remarkFileDownloadLinks, remarkLocalFileLinks]
export const streamdownRehypePlugins: Pluggable[] = [rehypeRaw, [rehypeSanitize, mdSanitizeSchema] as Pluggable]
export const streamdownMath = createMathPlugin({ singleDollarTextMath: true })
