import { exportMarkdown, exportMessageText, type DocumentExportFormat, type ExportContent } from './text'

/** A PDF or Word file. Both are drawn by a browser: the iPhone app makes them in a web view. */
export async function exportDocument(format: DocumentExportFormat, title: string, content: ExportContent): Promise<Blob> {
  if (format === 'pdf') {
    const { generatePdfFromMarkdown } = await import('./pdf')
    return generatePdfFromMarkdown(title, exportMarkdown(content))
  }
  const { generateDocxFromMarkdown, generateDocxFromMessages } = await import('./docx')
  return typeof content === 'string'
    ? generateDocxFromMarkdown(title, content)
    : generateDocxFromMessages(title, content.map(message => ({ role: message.role, content: exportMessageText(message) })))
}
