import type { Nodes, PhrasingContent, RootContent } from 'mdast'
import type { IRunOptions, ParagraphChild } from 'docx'
import { parseNoteMarkdown } from '@overlay/app-core/note-markdown'

interface ExportMessage {
  role: string
  content: string
}

type Docx = typeof import('docx')
type Block = InstanceType<Docx['Paragraph']> | InstanceType<Docx['Table']>
type ParagraphOptions = Exclude<ConstructorParameters<Docx['Paragraph']>[0], string>
type RunStyle = Pick<IRunOptions, 'bold' | 'italics' | 'strike' | 'style'>

/** The space between A4 margins of one inch, and one step of a list, in twentieths of a point. */
const PAGE_WIDTH = 9026
const STEP = 720
const RULE = { style: 'single', size: 4, color: 'D4D4D8' } as const

/** Draws parsed Markdown as Word paragraphs and tables. One per file, as numbered lists are declared on the file. */
class WordWriter {
  private readonly numbered: Array<{ reference: string; start: number }> = []

  constructor(private readonly docx: Docx) {}

  title(text: string): Block {
    return new this.docx.Paragraph({ text, heading: this.docx.HeadingLevel.TITLE, spacing: { after: 200 } })
  }

  role(text: string): Block {
    return new this.docx.Paragraph({ text, heading: this.docx.HeadingLevel.HEADING_3, spacing: { before: 200, after: 100 } })
  }

  markdown(text: string): Block[] {
    return this.blocks(parseNoteMarkdown(text).children)
  }

  file(children: Block[]): Promise<Blob> {
    const { Document, Packer, LevelFormat, AlignmentType } = this.docx
    return Packer.toBlob(new Document({
      numbering: {
        config: this.numbered.map(({ reference, start }) => ({
          reference,
          levels: Array.from({ length: 9 }, (_, level) => ({
            level, start, format: LevelFormat.DECIMAL, text: `%${level + 1}.`, alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: STEP * (level + 1), hanging: 360 } } },
          })),
        })),
      },
      sections: [{ children }],
    }))
  }

  private blocks(nodes: readonly RootContent[], options: ParagraphOptions = {}, level = 0): Block[] {
    return nodes.flatMap(node => this.block(node, options, level))
  }

  private block(node: RootContent, options: ParagraphOptions, level: number): Block[] {
    const { Paragraph, TextRun, HeadingLevel } = this.docx
    const spaced = { spacing: { after: 120 }, ...options }
    switch (node.type) {
      case 'heading':
        return [new Paragraph({ ...options, heading: HeadingLevel[`HEADING_${node.depth}`], spacing: { before: 200, after: 100 }, children: this.words(node.children) })]
      case 'paragraph':
        return [new Paragraph({ ...spaced, children: this.words(node.children) })]
      case 'list': {
        const depth = Math.min(level, 8)
        const reference = `list-${this.numbered.length}`
        if (node.ordered) this.numbered.push({ reference, start: node.start ?? 1 })
        const inside: ParagraphOptions = { ...options, spacing: { after: 60 }, indent: { left: STEP * (depth + 1) } }
        return node.children.flatMap(item => {
          const ticked = typeof item.checked === 'boolean' ? (item.checked ? '☑ ' : '☐ ') : null
          const mark: ParagraphOptions = ticked ? {} : node.ordered ? { numbering: { reference, level: depth } } : { bullet: { level: depth } }
          const [first, ...rest] = item.children
          const lead = first?.type === 'paragraph' ? this.words(first.children) : []
          return [
            new Paragraph({ ...(ticked ? inside : { ...options, spacing: { after: 60 } }), ...mark, children: ticked ? [new TextRun(ticked), ...lead] : lead }),
            ...this.blocks(first?.type === 'paragraph' ? rest : item.children, inside, level + 1),
          ]
        })
      }
      case 'blockquote':
        return this.blocks(node.children, { ...options, indent: { left: STEP / 2 + STEP * level }, border: { left: { ...RULE, size: 12, space: 12 } } }, level)
      case 'code':
        return [this.monospace(node.value, spaced)]
      case 'math':
        return [this.monospace(node.value, spaced)]
      case 'thematicBreak':
        return [new Paragraph({ ...spaced, border: { bottom: { ...RULE, space: 1 } } })]
      case 'table': {
        const columns = Math.max(1, ...node.children.map(row => row.children.length))
        return [this.table(node.children.map(row => row.children.map(cell => cell.children)), columns), new Paragraph({ spacing: { after: 60 } })]
      }
      case 'footnoteDefinition':
        return [new Paragraph({ ...spaced, children: [new TextRun(`[${node.identifier}]`)] }), ...this.blocks(node.children, options, level)]
      case 'html':
        return this.plain(node.value, spaced)
      case 'definition':
      case 'yaml':
        return []
      default:
        return 'children' in node ? this.blocks((node as { children: RootContent[] }).children, options, level) : [new Paragraph({ ...spaced, children: this.words([node as PhrasingContent]) })]
    }
  }

  private plain(html: string, options: ParagraphOptions): Block[] {
    const text = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '').trim()
    return text ? [new this.docx.Paragraph({ ...options, children: [new this.docx.TextRun(text)] })] : []
  }

  private monospace(value: string, options: ParagraphOptions): Block {
    const { Paragraph, TextRun } = this.docx
    return new Paragraph({
      ...options,
      shading: { fill: 'F4F4F5' },
      children: value.split('\n').map((line, index) => new TextRun({ text: line, font: 'Courier New', size: 20, break: index ? 1 : 0 })),
    })
  }

  private table(rows: PhrasingContent[][][], columns: number): Block {
    const { Table, TableRow, TableCell, Paragraph, WidthType } = this.docx
    const width = Math.floor(PAGE_WIDTH / columns)
    const borders = { top: RULE, bottom: RULE, left: RULE, right: RULE }
    return new Table({
      width: { size: width * columns, type: WidthType.DXA },
      columnWidths: Array.from({ length: columns }, () => width),
      rows: rows.map((cells, row) => new TableRow({
        tableHeader: row === 0,
        cantSplit: true,
        children: Array.from({ length: columns }, (_, column) => new TableCell({
          width: { size: width, type: WidthType.DXA },
          borders,
          margins: { top: 80, bottom: 80, left: 120, right: 120 },
          shading: row === 0 ? { fill: 'F4F4F5' } : undefined,
          children: [new Paragraph({ children: this.words(cells[column] ?? [], row === 0 ? { bold: true } : {}) })],
        })),
      })),
    })
  }

  private words(nodes: readonly PhrasingContent[], style: RunStyle = {}): ParagraphChild[] {
    const { TextRun, ExternalHyperlink } = this.docx
    return nodes.flatMap((node): ParagraphChild[] => {
      switch (node.type) {
        case 'text':
          return node.value.split('\n').map((text, index) => new TextRun({ ...style, text: index ? ` ${text}` : text }))
        case 'strong':
          return this.words(node.children, { ...style, bold: true })
        case 'emphasis':
          return this.words(node.children, { ...style, italics: true })
        case 'delete':
          return this.words(node.children, { ...style, strike: true })
        case 'inlineCode':
        case 'inlineMath':
          return [new TextRun({ ...style, text: node.value, font: 'Courier New', shading: { fill: 'F4F4F5' } })]
        case 'break':
          return [new TextRun({ break: 1 })]
        case 'link':
          // Only addresses a reader can follow outside the app become links.
          return /^(?:https?:|mailto:)/i.test(node.url)
            ? [new ExternalHyperlink({ link: node.url, children: this.words(node.children, { ...style, style: 'Hyperlink' }) })]
            : this.words(node.children, style)
        case 'image':
          return node.alt ? [new TextRun({ ...style, text: node.alt })] : []
        case 'footnoteReference':
          return [new TextRun({ ...style, text: `[${node.identifier}]`, superScript: true })]
        case 'html':
          return /^<br\s*\/?>$/i.test(node.value) ? [new TextRun({ break: 1 })] : []
        default:
          return 'children' in node ? this.words((node as Extract<Nodes, { children: PhrasingContent[] }>).children, style) : []
      }
    })
  }
}

export async function generateDocxFromMessages(title: string, messages: ExportMessage[]): Promise<Blob> {
  const word = new WordWriter(await import('docx'))
  return word.file([
    word.title(title),
    ...messages.flatMap(message => [word.role(message.role === 'user' ? 'User' : 'Assistant'), ...word.markdown(message.content)]),
  ])
}

export async function generateDocxFromMarkdown(title: string, markdown: string): Promise<Blob> {
  const word = new WordWriter(await import('docx'))
  return word.file([word.title(title), ...word.markdown(markdown)])
}
