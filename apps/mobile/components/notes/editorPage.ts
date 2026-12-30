/** What the editor's web page needs on top of the editor itself: its look, the title, and a small set of commands. */

export type EditorColors = { background: string; foreground: string; muted: string; faint: string; border: string; surface: string; link: string; check: string }

/** Which buttons above the keyboard are on. */
export type EditorState = { focused: boolean; bold: boolean; italic: boolean; heading: number; bullets: boolean; numbers: boolean; checks: boolean; undo: boolean }

export type EditorCommand = 'bold' | 'italic' | 'body' | 'title' | 'heading' | 'bullets' | 'numbers' | 'checks' | 'undo' | 'hide' | 'write'

export type EditorEvent =
  | { type: 'note-ready'; payload: string }
  | { type: 'note-replaced'; payload: string }
  | { type: 'note-html'; payload: string }
  | { type: 'note-title'; payload: string }
  | { type: 'note-state'; payload: EditorState }
  | { type: 'note-link'; payload: string }
  | { type: 'note-check' }

const TICK = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M7 12.4l3.4 3.4L17 9'/%3E%3C/svg%3E"

export function editorCss(colors: EditorColors, dark: boolean, fonts = ''): string {
  return `${fonts}
  :root { color-scheme: ${dark ? 'dark' : 'light'}; }
  html, body { background: ${colors.background}; -webkit-text-size-adjust: 100%; }
  body, #note-title { font-family: Geist, -apple-system, sans-serif; color: ${colors.foreground}; caret-color: ${colors.foreground}; -webkit-font-smoothing: antialiased; }
  #root > div:nth-of-type(1) { position: static; height: auto; overflow: visible; }
  #note-title { display: block; box-sizing: border-box; width: 100%; margin: 0; padding: 6px 24px 0; border: 0; outline: 0; resize: none; overflow: hidden; background: none; font-size: 30px; font-weight: 600; letter-spacing: -0.8px; line-height: 35px; }
  #note-title::placeholder { color: ${colors.faint}; }
  #root .ProseMirror { min-height: calc(100vh - 90px); box-sizing: border-box; padding: 14px 24px 34vh; font-size: 17px; line-height: 1.56; overflow-wrap: anywhere; }
  #root .ProseMirror > :first-child { margin-top: 0; }
  #root .ProseMirror p { margin: 0 0 12px; }
  #root .ProseMirror h1, #root .ProseMirror h2, #root .ProseMirror h3, #root .ProseMirror h4, #root .ProseMirror h5, #root .ProseMirror h6 { font-weight: 600; letter-spacing: -0.4px; line-height: 1.25; margin: 22px 0 6px; font-size: 18px; }
  #root .ProseMirror h1 { font-size: 25px; letter-spacing: -0.6px; }
  #root .ProseMirror h2 { font-size: 21px; }
  #root .ProseMirror strong { font-weight: 600; }
  #root .ProseMirror ul, #root .ProseMirror ol { margin: 0 0 12px; padding-left: 24px; }
  #root .ProseMirror li { margin: 4px 0; }
  #root .ProseMirror li p { margin: 0; }
  #root .ProseMirror li > ul, #root .ProseMirror li > ol, #root .ProseMirror li > div > ul { margin-bottom: 0; }
  #root .ProseMirror a { color: ${colors.link}; text-decoration: none; }
  #root .ProseMirror code { background: ${colors.surface}; color: inherit; border-radius: 6px; padding: 1px 5px; font: 15px Menlo, monospace; }
  #root .ProseMirror blockquote { margin: 0 0 12px; border-left: 3px solid ${colors.border}; padding-left: 14px; color: ${colors.muted}; }
  #root .ProseMirror mark { color: ${dark ? '#18181b' : 'inherit'}; border-radius: 3px; }
  #root .ProseMirror img { display: block; max-width: 100%; height: auto; margin: 6px 0 16px; border-radius: 14px; }
  #root .ProseMirror img.ProseMirror-selectednode { outline: 2px solid ${colors.link}; outline-offset: 2px; }
  #root .ProseMirror .is-editor-empty:first-child::before { color: ${colors.faint}; }
  #root ul[data-type="taskList"] { padding: 0; list-style: none; }
  #root ul[data-type="taskList"] li { display: flex; gap: 12px; padding: 5px 0; margin: 0; align-items: flex-start; }
  #root ul[data-type="taskList"] li > label { flex: none; display: flex; margin: 1px 0 0; padding: 0; height: 24px; user-select: none; -webkit-user-select: none; }
  #root ul[data-type="taskList"] li > div { flex: 1; min-width: 0; }
  #root ul[data-type="taskList"] li > label > input { -webkit-appearance: none; appearance: none; box-sizing: border-box; width: 24px; height: 24px; margin: 0; padding: 0; border: 1.8px solid ${colors.faint}; border-radius: 12px; background: none; }
  #root ul[data-type="taskList"] li > label > input:checked { border-color: ${colors.check}; background: ${colors.check} url("${TICK}") center / 22px no-repeat; }
  #root ul[data-type="taskList"] li[data-checked="true"] > div > p { color: ${colors.muted}; text-decoration: line-through; }
  @media (prefers-reduced-motion: no-preference) {
    #root ul[data-type="taskList"] li > label > input { transition: background-color .18s, border-color .18s; }
    #root ul[data-type="taskList"] li > div > p { transition: color .18s; }
  }`
}

/**
 * Runs in the page once the editor exists, reached through its element, which TipTap links to it. It is text because the
 * app can't read its own compiled functions back.
 */
const PAGE = String.raw`(title, placeholder) => {
  const root = window
  const ed = document.querySelector('.ProseMirror')?.editor
  if (!ed || root.noteDo) return
  const post = (type, payload) => root.ReactNativeWebView.postMessage(JSON.stringify({ type, payload }))

  const heading = document.createElement('textarea')
  heading.id = 'note-title'
  heading.rows = 1
  heading.maxLength = 100
  heading.placeholder = 'Untitled'
  heading.value = title
  heading.setAttribute('aria-label', 'Note title')
  heading.enterKeyHint = 'next'
  document.body.insertBefore(heading, document.body.firstChild)
  const fit = () => {
    heading.style.height = '0'
    heading.style.height = heading.scrollHeight + 'px'
  }
  fit()
  root.addEventListener('resize', fit)
  document.fonts?.ready.then(fit)
  heading.addEventListener('input', () => {
    if (heading.value.includes('\n')) heading.value = heading.value.replace(/\n/g, ' ')
    fit()
    post('note-title', heading.value)
  })
  heading.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    ed.commands.focus('start')
  })
  ed.view.dom.setAttribute('aria-label', placeholder)
  // Room for the bar that floats over the bottom of the page while writing.
  const room = { top: 24, bottom: 84, left: 0, right: 0 }
  ed.view.setProps({ scrollMargin: room, scrollThreshold: room })

  let last = ed.getHTML()
  let timer = 0
  const send = () => {
    root.clearTimeout(timer)
    timer = 0
    const html = ed.getHTML()
    if (html === last) return
    last = html
    post('note-html', html)
  }
  ed.on('update', () => {
    root.clearTimeout(timer)
    timer = root.setTimeout(send, 120)
  })
  ed.on('blur', send)

  let told = ''
  const tell = () => {
    const state = {
      focused: ed.isFocused, bold: ed.isActive('bold'), italic: ed.isActive('italic'), heading: ed.getAttributes('heading').level || 0,
      bullets: ed.isActive('bulletList'), numbers: ed.isActive('orderedList'), checks: ed.isActive('taskList'), undo: ed.can().undo(),
    }
    const now = JSON.stringify(state)
    if (now === told) return
    told = now
    post('note-state', state)
  }
  for (const event of ['transaction', 'focus', 'blur']) ed.on(event, tell)

  // While only reading, a tick or a link works without bringing up the keyboard.
  let start = null
  document.addEventListener('touchstart', (event) => { start = event.touches.length === 1 ? event.touches[0] : null }, { passive: true })
  document.addEventListener('touchend', (event) => {
    const end = event.changedTouches[0]
    const target = event.target
    if (!start || !end || !target?.closest || Math.abs(end.clientX - start.clientX) + Math.abs(end.clientY - start.clientY) > 10) return
    const label = target.closest('li > label')
    if (label && ed.view.dom.contains(label)) {
      event.preventDefault()
      const at = ed.view.posAtDOM(label.parentElement, 0) - 1
      const node = ed.state.doc.nodeAt(at)
      if (node?.type.name !== 'taskItem') return
      ed.view.dispatch(ed.state.tr.setNodeMarkup(at, undefined, { ...node.attrs, checked: !node.attrs.checked }))
      post('note-check')
      return
    }
    const link = target.closest('a[href]')
    if (link && !ed.isFocused) {
      event.preventDefault()
      post('note-link', link.href)
    }
  }, { passive: false })

  root.noteDo = (name) => {
    if (name === 'hide') {
      heading.blur()
      ed.commands.blur()
      return
    }
    if (name === 'write') {
      if (heading.value || !ed.isEmpty) ed.commands.focus('end')
      else heading.focus()
      return
    }
    const chain = ed.chain().focus()
    const level = name === 'title' ? 1 : name === 'heading' ? 2 : 0
    if (level) chain.setHeading({ level })
    else if (name === 'body') chain.setParagraph()
    else if (name === 'bold') chain.toggleBold()
    else if (name === 'italic') chain.toggleItalic()
    else if (name === 'bullets') chain.toggleBulletList()
    else if (name === 'numbers') chain.toggleOrderedList()
    else if (name === 'checks') chain.toggleTaskList()
    else chain.undo()
    chain.run()
  }
  root.notePhoto = (src) => ed.chain().focus().insertContent([{ type: 'image', attrs: { src } }, { type: 'paragraph' }]).scrollIntoView().run()
  /** Someone else changed the note: take their version and keep the cursor about where it was. */
  root.noteReplace = (html, name) => {
    if (heading.value !== name) {
      heading.value = name
      fit()
    }
    if (html === null) return
    const { from, to } = ed.state.selection
    ed.commands.setContent(html, { emitUpdate: false })
    const end = ed.state.doc.content.size
    ed.commands.setTextSelection({ from: Math.min(from, end), to: Math.min(to, end) })
    last = ed.getHTML()
    post('note-replaced', last)
  }
  root.noteReveal = () => { if (ed.isFocused) ed.commands.scrollIntoView() }
  post('note-ready', last)
}`

export const startEditorPage = (title: string): string => `(${PAGE})(${JSON.stringify(title)}, 'Note'); true;`
export const editorCommand = (command: EditorCommand): string => `window.noteDo?.('${command}'); true;`
export const insertPhoto = (dataUrl: string): string => `window.notePhoto?.(${JSON.stringify(dataUrl)}); true;`
/** `html` is null when only the title changed. */
export const replaceNote = (html: string | null, title: string): string => `window.noteReplace?.(${JSON.stringify(html)}, ${JSON.stringify(title)}); true;`
export const REVEAL_CURSOR = 'window.noteReveal?.(); true;'
