/** Plain names and symbols for files, shared by conversation cards, lists and file pages. */
type FileLike = { name: string; kind?: string; mimeType?: string }

const EXTENSIONS: Record<string, [label: string, symbol: string]> = {
  pdf: ['PDF', 'doc.richtext'],
  doc: ['Document', 'doc.text'], docx: ['Document', 'doc.text'], md: ['Document', 'doc.text'], txt: ['Text', 'doc.text'], rtf: ['Document', 'doc.text'],
  xls: ['Spreadsheet', 'tablecells'], xlsx: ['Spreadsheet', 'tablecells'], csv: ['Spreadsheet', 'tablecells'], tsv: ['Spreadsheet', 'tablecells'], numbers: ['Spreadsheet', 'tablecells'],
  ppt: ['Slides', 'rectangle.on.rectangle'], pptx: ['Slides', 'rectangle.on.rectangle'], key: ['Slides', 'rectangle.on.rectangle'],
  png: ['Photo', 'photo'], jpg: ['Photo', 'photo'], jpeg: ['Photo', 'photo'], gif: ['Photo', 'photo'], webp: ['Photo', 'photo'], heic: ['Photo', 'photo'], avif: ['Photo', 'photo'],
  mp4: ['Video', 'play.rectangle'], mov: ['Video', 'play.rectangle'], webm: ['Video', 'play.rectangle'],
  mp3: ['Audio', 'waveform'], wav: ['Audio', 'waveform'], m4a: ['Audio', 'waveform'],
  html: ['Web page', 'globe'], zip: ['Archive', 'doc.zipper'],
}

function kindOf(file: FileLike): [string, string] {
  if (file.kind === 'note') return ['Note', 'doc.text']
  if (file.mimeType?.startsWith('image/')) return EXTENSIONS.png!
  if (file.mimeType?.startsWith('video/')) return EXTENSIONS.mp4!
  if (file.mimeType?.startsWith('audio/')) return EXTENSIONS.mp3!
  if (file.mimeType === 'application/pdf') return EXTENSIONS.pdf!
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? ''
  return EXTENSIONS[extension] ?? ['File', 'doc']
}

export const isFolder = (file: { type?: string; kind?: string }): boolean => file.type === 'folder' || file.kind === 'folder'

export const fileTypeLabel = (file: FileLike): string => kindOf(file)[0]
export const fileSymbol = (file: FileLike): string => kindOf(file)[1]

const size = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`)

function edited(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'Edited just now'
  if (minutes < 60) return `Edited ${minutes} min ago`
  if (minutes < 60 * 24) return `Edited ${Math.floor(minutes / 60)} hr ago`
  return `Edited ${new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
}

/** The quiet line under a file's name. */
export const fileMeta = (file: FileLike & { updatedAt: number; sizeBytes?: number }, now: number): string =>
  file.kind === 'note' ? edited(file.updatedAt, now) : fileTypeLabel(file) + (file.sizeBytes ? `, ${size(file.sizeBytes)}` : '')

/**
 * How a file's page shows it: a zoomable photo, a web page, a sheet, its text at reading size, or the original drawn by iOS
 * (PDF, slides, spreadsheets, video, sound).
 */
export function fileView(file: FileLike & { downloadUrl?: string; textContent?: string; content?: string }): 'photo' | 'page' | 'sheet' | 'text' | 'native' {
  if (file.kind === 'note') return 'text'
  const label = fileTypeLabel(file)
  const text = file.textContent ?? file.content
  if (label === 'Photo' && file.downloadUrl) return 'photo'
  if (label === 'Web page' && text) return 'page'
  if (/\.(csv|tsv)$/i.test(file.name) && (text || file.downloadUrl)) return 'sheet'
  if (!file.downloadUrl) return 'text'
  // Text that was pulled out of a PDF or a slide deck is not the document, so those show the original.
  if (['PDF', 'Slides', 'Spreadsheet', 'Video', 'Audio'].includes(label) || /\.(docx?|rtf|pages)$/i.test(file.name)) return 'native'
  return text ? 'text' : 'native'
}

/** The file behind Overlay's own content address, so a picture in a conversation can open its page. */
export function fileIdFromUrl(url: string): string | undefined {
  const raw = /\/api\/v1\/files\/([^/?#]+)\/content/.exec(url)?.[1]
  if (!raw) return undefined
  try {
    return decodeURIComponent(raw)
  } catch {
    return undefined
  }
}
