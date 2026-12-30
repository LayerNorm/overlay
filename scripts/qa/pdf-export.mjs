// Run from the repository root with Playwright Chromium installed.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/postcss'
import { build } from 'esbuild'
import parsePdf from 'pdf-parse/lib/pdf-parse.js'
import { chromium } from 'playwright'
import postcss from 'postcss'

// Count separated rows of ink in each decoded RGB page, including the title and heading.
// A valid PDF header alone would miss a blank bitmap or a missing final page.
async function inspectPage(page) {
  const operations = await page.getOperatorList()
  const [imageId] = operations.argsArray.find(args => args?.length === 3 && typeof args[0] === 'string')
  const image = await new Promise(resolve => page.objs.get(imageId, resolve))
  const stride = image.width * 3
  let lines = 0
  let lastInk = -10
  for (let row = 0; row < image.height; row++) {
    const pixels = image.data.subarray(row * stride, (row + 1) * stride)
    if (!pixels.some(value => value < 100)) continue
    if (row - lastInk > 6) lines++
    lastInk = row
  }
  return { lines, bottomClearance: image.height - lastInk - 1 }
}

const from = resolve('src/app/globals.css')
const { css } = await postcss([tailwindcss()]).process(await readFile(from, 'utf8'), { from })
const bundle = await build({
  entryPoints: ['src/shared/export/pdf.ts'],
  bundle: true,
  globalName: 'pdfExport',
  write: false,
})
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 700 } })
  await page.setContent('<!doctype html><html><body></body></html>')
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  for (const [theme, lines] of [['light', 1], ['dark', 120]]) {
    const encoded = await page.evaluate(async ({ theme, lines }) => {
      document.documentElement.dataset.theme = theme
      const body = Array.from({ length: lines }, (_, i) => `Line ${i + 1} with **bold** and café. Typography`).join('\n')
      const blob = await pdfExport.generatePdfFromMarkdown('Quarterly report', '# Summary\n\n' + body)
      return await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(blob)
      })
    }, { theme, lines })
    const pdf = Buffer.from(encoded, 'base64')
    const data = pdf.toString('latin1')
    if (process.env.PDF_OUTPUT_DIR) await writeFile(resolve(process.env.PDF_OUTPUT_DIR, theme + '.pdf'), pdf)
    assert.ok(data.startsWith('%PDF-') && data.trimEnd().endsWith('%%EOF'))
    const pages = []
    const { numpages } = await parsePdf(pdf, {
      async pagerender(page) {
        pages.push(await inspectPage(page))
        return ''
      },
    })
    const counts = pages.map(page => page.lines)
    assert.equal(counts.length, numpages)
    assert.ok(pages.every(page => page.bottomClearance > 0), 'Text touches the bottom edge of a PDF bitmap')
    assert.ok(lines === 1 ? numpages === 1 : numpages > 1)
    assert.ok(counts.every(count => count > 0))
    assert.equal(counts.reduce((sum, count) => sum + count, 0), lines + 2)
    assert.equal(await page.locator('iframe').count(), 0)
    console.log(theme, numpages, 'pages, lines per page', counts)
  }
  // Equations and checkboxes arrive as empty tags. Each must leave ink: heading, equation, two list items.
  const drawn = await page.evaluate(async () => {
    const blob = await pdfExport.generatePdfFromMarkdown('Drawn parts', '$$\n\\frac{a}{b}\n$$\n\n- [x] Done\n- [ ] Open')
    return Array.from(new Uint8Array(await blob.arrayBuffer()))
  })
  const drawnPages = []
  await parsePdf(Buffer.from(drawn), { async pagerender(page) { drawnPages.push(await inspectPage(page)); return '' } })
  if (process.env.PDF_OUTPUT_DIR) await writeFile(resolve(process.env.PDF_OUTPUT_DIR, 'drawn.pdf'), Buffer.from(drawn))
  assert.deepEqual(drawnPages.map(page => page.lines), [4])
} finally {
  await browser.close()
}
