import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { generateDocxFromMarkdown, generateDocxFromMessages } from './docx'

// The zip reader the Word library itself writes with.
const require = createRequire(import.meta.url)
const zip = createRequire(require.resolve('docx'))('jszip') as { loadAsync(data: ArrayBuffer): Promise<{ file(name: string): { async(type: 'string'): Promise<string> } }> }
const part = async (file: Blob, name = 'word/document.xml') =>
  (await zip.loadAsync(await file.arrayBuffer())).file(name).async('string')
const words = (xml: string) => Array.from(xml.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g), match => match[1]).join('|')

test('a table in a chat is a table in Word, not pipes', async () => {
  const xml = await part(await generateDocxFromMessages('Trip', [{ role: 'assistant', content: '| River | Length |\n| --- | --- |\n| Nile | **6,650** |' }]))
  assert.equal(xml.match(/<w:tr>|<w:tr /g)?.length, 2)
  assert.equal(xml.match(/<w:tc>/g)?.length, 4)
  assert.doesNotMatch(words(xml), /---|\*\*/)
})

test('numbered lists keep their first number, and links open', async () => {
  const file = await generateDocxFromMarkdown('Plan', '3. three\n4. four\n\n- [x] done\n\nSee [the site](https://example.com) or [this](/app/files).')
  assert.match(await part(file, 'word/numbering.xml'), /<w:start w:val="3"\/>/)
  assert.match(await part(file, 'word/_rels/document.xml.rels'), /Target="https:\/\/example\.com/)
  const xml = await part(file)
  assert.equal(xml.match(/<w:hyperlink/g)?.length, 1)
  assert.match(words(xml), /☑ \|done/)
})

test('words around code are written once', async () => {
  const xml = await part(await generateDocxFromMarkdown('Plan', 'Run `bun dev` first'))
  assert.equal(words(xml), 'Plan|Run |bun dev| first')
})
