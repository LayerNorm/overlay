/** One plain line for a conversation list: no Markdown marks, attachment notes or line breaks. */
export function messagePreviewText(text: string, max = 140): string {
  const documents = /\[Indexed documents: ([^\]]+)\]/.exec(text)?.[1]
  const plain = text
    .replace(/\[(?:Indexed documents:|Attached )[^\]]*\]/g, ' ')
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d{1,3}[.)])\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*$/gm, ' ')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/(^|\s)[*_](\S(?:[^*_\n]*\S)?)[*_](?=\s|[.,;:!?)]|$)/g, '$1$2')
    .replace(/\s*\|\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const line = plain || (documents ? documents.trim() : '')
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`
}
