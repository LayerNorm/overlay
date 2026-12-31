/** Saving a chat or note as a file. PDF and Word need a browser (`./document`); everything here runs anywhere. */
export const EXPORT_FORMATS = [
  { format: 'pdf', label: 'PDF', detail: 'Looks the same everywhere', extension: 'pdf', mimeType: 'application/pdf' },
  { format: 'docx', label: 'Word', detail: 'Easy to edit', extension: 'docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { format: 'markdown', label: 'Markdown', detail: 'Plain text with headings', extension: 'md', mimeType: 'text/markdown' },
  { format: 'json', label: 'JSON', detail: 'Everything, for other apps', extension: 'json', mimeType: 'application/json' },
] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]['format']
export type TextExportFormat = Extract<ExportFormat, 'markdown' | 'json'>
export type DocumentExportFormat = Exclude<ExportFormat, TextExportFormat>

export interface ExportMessage {
  role: string
  content: string
  parts?: Array<{ type: string; text?: string }>
}

export interface ExportDetails {
  createdAt?: number
  updatedAt?: number
  modelIds?: string[]
}

/** What is saved: a chat's messages, or a note's Markdown. */
export type ExportContent = string | readonly ExportMessage[]

export const exportFormat = (format: ExportFormat) => EXPORT_FORMATS.find(entry => entry.format === format)!

export function exportFileName(title: string, format: ExportFormat): string {
  return `${title.replace(/[^a-z0-9]/gi, '_').toLowerCase() || 'export'}.${exportFormat(format).extension}`
}

export function exportMessageText(message: ExportMessage): string {
  return message.content || (message.parts ?? []).filter(part => part.type === 'text').map(part => part.text).join('')
}

export const exportRoleName = (role: string) => role === 'user' ? 'User' : 'Assistant'

/** The words alone, as Markdown: what Copy puts on the clipboard. */
export function exportMarkdown(content: ExportContent): string {
  if (typeof content === 'string') return content
  return content.map(message => `### ${exportRoleName(message.role)}\n\n${exportMessageText(message)}\n`).join('\n---\n\n')
}

export function exportText(format: TextExportFormat, title: string, content: ExportContent, details?: ExportDetails): string {
  if (format === 'markdown') return `---\ntitle: ${title}\ndate: ${new Date().toISOString()}\n---\n\n${exportMarkdown(content)}`
  const metadata = { ...details, title }
  return JSON.stringify(typeof content === 'string'
    ? { type: 'note', title, metadata, content }
    : { type: 'chat', title, metadata, messages: content.map(message => ({ role: message.role, content: exportMessageText(message) })) }, null, 2)
}
