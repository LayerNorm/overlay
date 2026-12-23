/** Rows of a comma, semicolon or tab separated file. Quoted cells may hold separators, line breaks and doubled quotes. */
export function parseCsv(input: string, limit = 5000): { rows: string[][]; more: boolean } {
  const text = input.replace(/^\uFEFF/, '')
  const first = text.slice(0, text.search(/\r|\n|$/)).replace(/"[^"]*"/g, '')
  const separator = ['\t', ';', ','].reduce((best, next) => (first.split(next).length > first.split(best).length ? next : best), ',')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell)
    cell = ''
    if (row.some((value) => value.trim())) rows.push(row)
    row = []
  }
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    if (quoted) {
      if (char !== '"') cell += char
      else if (text[index + 1] === '"') { cell += '"'; index++ }
      else quoted = false
    } else if (char === '"' && !cell) quoted = true
    else if (char === separator) { row.push(cell); cell = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++
      endRow()
      if (rows.length >= limit) return { rows, more: text.slice(index + 1).trim().length > 0 }
    } else cell += char
  }
  if (cell || row.length) endRow()
  return { rows, more: false }
}

/** Amounts, percentages and plain numbers line up on the right, as in a spreadsheet. */
export const isAmount = (value: string): boolean => /^\(?[-+−]?\s?[$€£¥₹]?\s?[-+−]?[\d.,]*\d\s?%?\)?$/.test(value.trim())
