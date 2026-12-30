/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const Module = require('node:module')
const esbuild = require('esbuild')

/** The real conversion, bundled as the app has it. */
function load(file) {
  const [{ text }] = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', file)], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent' }).outputFiles
  const loaded = new Module(file)
  loaded._compile(text, path.join(__dirname, `${path.basename(file)}.bundle.cjs`))
  return loaded.exports
}
const { openInEditor, readEditor, editorKept } = load('components/notes/noteText.ts')
const colors = { foreground: '#111', muted: '#777', border: '#ddd', surface: '#eee' }
const open = (markdown) => openInEditor(markdown, colors, 'kept')
const round = (markdown) => {
  const note = open(markdown)
  assert.ok(note, `should open as rich text: ${markdown}`)
  return readEditor(note.html, note)
}

const EVERYDAY = `# Launch plan

Some **bold**, *slanted*, ~~gone~~, <u>under</u>, \`code\` and a [link](https://example.com/a_b).
It costs $5 and then $6, 50% off & more.

## Steps

- one
  - nested
- two

3. third
4. fourth

- [x] done
- [ ] not done

> A quote

![A photo](https://example.com/a.png)
`

test('everyday notes open as rich text and come back the same', () => {
  const back = round(EVERYDAY)
  assert.equal(round(back), back)
  for (const part of ['# Launch plan', '**bold**', '*slanted*', '~~gone~~', '<u>under</u>', '`code`', '[link](https://example.com/a_b)', '  - nested', '3. third', '- [x] done', '- [ ] not done', '> A quote', '![A photo](https://example.com/a.png)'])
    assert.ok(back.includes(part), part)
  assert.equal(round(''), '')
})

test('blocks the editor cannot edit are shown as pictures and saved untouched', () => {
  const blocks = ['| Item | Cost |\n| ---- | ---: |\n| Lamp (tall) | $62 |', '```ts\nconst a = "$1"\n\nif (a) run()\n```', '---', '$$\nx^2\n$$', '<div data-youtube-video=""><iframe src="https://www.youtube.com/embed/abc"></iframe></div>']
  for (const block of blocks) {
    const note = open(`Before\n\n${block}\n\nAfter\n`)
    assert.ok(note, block)
    assert.equal(note.blocks.length, 1)
    assert.doesNotMatch(note.html, /<table|<pre|<hr|<iframe|block-math/)
    const edited = readEditor(note.html.replace('Before', 'Changed'), note)
    assert.ok(edited.startsWith('Changed\n\n'))
    assert.ok(edited.endsWith('\n\nAfter\n'))
    assert.equal(readEditor(note.html, note), round(edited).replace('Changed', 'Before'))
    // A dollar sign may gain the backslash that keeps it a price; nothing else changes.
    assert.ok(edited.replace(/ +/g, ' ').replace(/\\\$/g, '$').includes(block.split('\n').at(-1).replace(/ +/g, ' ')), edited)
  }
})

test('a kept block goes back even when its picture was moved into a list or next to words', () => {
  const note = open('Intro\n\n```\nline\n```\n')
  const picture = /<img [^>]*>/.exec(note.html)[0]
  assert.equal(readEditor(`<ul><li><p>one</p>${picture}</li></ul>`, note), '- one\n  ```\n  line\n  ```\n')
  assert.match(readEditor(`<p>words ${picture}</p>`, note), /words[\s\S]*```\nline\n```/)
  assert.equal(readEditor('<p>Intro</p>', note), 'Intro\n')
})

test('code and tables inside a list or a quote are kept too', () => {
  const back = round('1. Run this\n\n   ```sh\n   bun test\n   ```\n\n2. Then rest\n\n> | a |\n> | - |\n> | 1 |\n')
  assert.match(back, /^1\. Run this\n {3}```sh\n {3}bun test\n {3}```\n2\. Then rest/)
  assert.match(back, /> \| 1 +\|/)
})

test('a note the editor would change opens as plain text instead', () => {
  for (const markdown of ['Fact[^1]\n\n[^1]: Source\n', 'Text <!-- keep me --> more\n', 'A <kbd>⌘</kbd> key and <font color="red">red</font>\n'])
    assert.equal(open(markdown), null, markdown)
})

test('what the editor shows is checked against what it was given', () => {
  const note = open('Water is H<sub>2</sub>O and **wet**\n')
  assert.ok(note)
  assert.equal(editorKept(note.html, note), true)
  assert.equal(editorKept('<p>Water is H2O and <strong>wet</strong></p>', note), false)
})

test('photos come back whole, wherever they are and however large', () => {
  const photo = (letter, length) => `data:image/jpeg;base64,${letter.repeat(length)}+/==`
  const markdown = `Before\n\n![One](${photo('A', 260_000)})\n\n1. Pears\n\n   ![](${photo('B', 90_000)})\n\n| a | b |\n| - | - |\n| ![](${photo('C', 400)}) | two |\n`
  const note = open(markdown)
  assert.ok(note)
  assert.ok(note.html.includes(photo('A', 260_000)))
  const back = readEditor(note.html, note)
  for (const url of [photo('A', 260_000), photo('B', 90_000), photo('C', 400)]) assert.equal(back.split(url).length, 2)
  assert.equal(editorKept(note.html, note), true)
  assert.equal(readEditor(open(back).html, note), back)
  assert.doesNotMatch(back + note.html, /SetAsidePhoto/)
})
