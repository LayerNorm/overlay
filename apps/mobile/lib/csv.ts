/** One line of a sheet: what its cells say, and exactly how the file writes it, line ending included. */
export type SheetRow = { cells: string[]; raw: string; end: string }
export type Sheet = { bom: string; separator: string; rows: SheetRow[] }

/** Reads one cell from `from`, and where it stops. Quoted cells may hold separators, line breaks and doubled quotes. */
function readCell(text: string, from: number, separator: string): { value: string; end: number } {
  let at = from
  let value = ''
  if (text[at] === '"') {
    at++
    for (;;) {
      const quote = text.indexOf('"', at)
      if (quote < 0) return { value: value + text.slice(at), end: text.length }
      value += text.slice(at, quote)
      at = quote + 1
      if (text[at] !== '"') break
      value += '"'
      at++
    }
  }
  const rest = at
  while (at < text.length && text[at] !== separator && text[at] !== '\n' && text[at] !== '\r') at++
  return { value: value + text.slice(rest, at), end: at }
}

/** A comma, semicolon or tab separated file, kept so that writing it back changes nothing but the cells that were edited. */
export function parseSheet(input: string, limit = Infinity): Sheet {
  const bom = input.startsWith('\uFEFF') ? '\uFEFF' : ''
  const text = input.slice(bom.length)
  const first = text.slice(0, text.search(/\r|\n|$/)).replace(/"[^"]*"/g, '')
  const separator = ['\t', ';', ','].reduce((best, next) => (first.split(next).length > first.split(best).length ? next : best), ',')
  const rows: SheetRow[] = []
  let at = 0
  while (at < text.length && rows.length < limit) {
    const start = at
    const cells: string[] = []
    for (;;) {
      const cell = readCell(text, at, separator)
      cells.push(cell.value)
      at = cell.end
      if (text[at] !== separator) break
      at++
    }
    const end = text.startsWith('\r\n', at) ? '\r\n' : text[at] ?? ''
    rows.push({ cells, raw: text.slice(start, at), end })
    at += end.length
  }
  return { bom, separator, rows }
}

export const sheetText = ({ bom, rows }: Sheet): string => bom + rows.map((row) => row.raw + row.end).join('')

/** The sheet with one cell changed. Every other cell keeps its own quotes and spacing. */
export function setCell(sheet: Sheet, row: number, column: number, value: string): Sheet {
  const { separator } = sheet
  const line = sheet.rows[row]
  if (!line || (line.cells[column] ?? '') === value) return sheet
  const written: string[] = []
  for (let at = 0; ;) {
    const { end } = readCell(line.raw, at, separator)
    written.push(line.raw.slice(at, end))
    if (line.raw[end] !== separator) break
    at = end + 1
  }
  while (written.length <= column) written.push('')
  const quoted = written[column]!.startsWith('"') || value.includes(separator) || /["\r\n]/.test(value)
  written[column] = quoted ? `"${value.replace(/"/g, '""')}"` : value
  const cells = written.map((_, index) => (index === column ? value : line.cells[index] ?? ''))
  const rows = [...sheet.rows]
  rows[row] = { cells, raw: written.join(separator), end: line.end }
  return { ...sheet, rows }
}

/** Amounts, percentages and plain numbers line up on the right, as in a spreadsheet. */
export const isAmount = (value: string): boolean => /^\(?[-+−]?\s?[$€£¥₹]?\s?[-+−]?[\d.,]*\d\s?%?\)?$/.test(value.trim())
