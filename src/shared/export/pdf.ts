const CONTENT_WIDTH = 700
const MARGIN = 40

// Only text runs and images should move a page break. A paragraph can span several pages.
function pageHeights(container: HTMLElement, pageHeight: number): number[] {
  const bounds = container.getBoundingClientRect()
  const height = Math.ceil(bounds.height)
  if (height <= pageHeight) return [height]

  const doc = container.ownerDocument
  const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const range = doc.createRange()
  const runs = Array.from(container.querySelectorAll('img'), image => image.getBoundingClientRect())
  while (walker.nextNode()) {
    range.selectNodeContents(walker.currentNode)
    for (const rect of Array.from(range.getClientRects())) runs.push(rect)
  }

  const heights: number[] = []
  let top = 0
  while (top + pageHeight < height) {
    let bottom = top + pageHeight
    for (const run of runs) {
      const start = Math.floor(run.top - bounds.top)
      if (start > top && start < bottom && run.bottom - bounds.top > bottom) bottom = start
    }
    heights.push(bottom - top)
    top = bottom
  }
  heights.push(height - top)
  return heights
}

/** The note editor draws equations and checkboxes itself, so here their tags are empty: write out what they hold. */
function showDrawnParts(container: HTMLElement) {
  for (const equation of Array.from(container.querySelectorAll<HTMLElement>('[data-latex]'))) {
    equation.textContent = equation.dataset.latex ?? ''
  }
  for (const item of Array.from(container.querySelectorAll<HTMLElement>('li[data-checked]'))) {
    (item.querySelector('p') ?? item).prepend(item.dataset.checked === 'true' ? '☑ ' : '☐ ')
  }
}

export async function generatePdfFromHtml(title: string, html: string): Promise<Blob> {
  const [{ jsPDF }, { default: html2canvas }, { default: DOMPurify }] = await Promise.all([
    import('jspdf'),
    import('html2canvas'),
    import('dompurify'),
  ])
  const safeHtml = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style'],
  })

  // html2canvas parses computed styles including inherited Tailwind colors such as oklch().
  // Render in a clean document with a fixed print width independent of the app window.
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  // html2canvas measures font baselines in the host document, even for iframe
  // content. Tailwind's block images push its 1px probe below the text.
  const probeStyle = document.createElement('style')
  probeStyle.textContent = `
    body > div[style*="visibility: hidden"] > span + img[width="1"][height="1"] {
      display: inline;
    }
  `
  frame.style.cssText = `position: fixed; left: -10000px; top: 0; width: ${CONTENT_WIDTH}px; border: 0;`
  document.body.appendChild(frame)
  document.head.appendChild(probeStyle)
  try {
    const doc = frame.contentDocument
    if (!doc) throw new Error('Could not initialize PDF rendering')
    const style = doc.createElement('style')
    style.textContent = `
      body { margin: 0; color: #1a1a1a; background: white; font: 16px/1.5 system-ui, sans-serif; }
      main { display: flow-root; width: ${CONTENT_WIDTH}px; overflow-wrap: anywhere; }
      h1 { font-size: 24px; margin: 0 0 20px; }
      main > :last-child { margin-bottom: 0; }
      p { white-space: pre-line; }
      pre { white-space: pre-wrap; }
      img { max-width: 100%; max-height: 960px; }
      table { border-collapse: collapse; width: 100%; table-layout: fixed; }
      th, td { border: 1px solid #ccc; padding: 4px; }
      [data-latex] { font-family: Georgia, serif; font-style: italic; }
      div[data-latex] { margin: 16px 0; text-align: center; }
      ul[data-type="taskList"] { list-style: none; padding-left: 0; }
    `
    doc.head.appendChild(style)
    const container = doc.createElement('main')
    const heading = doc.createElement('h1')
    heading.textContent = title
    container.innerHTML = safeHtml
    showDrawnParts(container)
    container.prepend(heading)
    doc.body.appendChild(container)
    await Promise.all(Array.from(container.querySelectorAll('img'), image => image.decode().catch(() => {})))

    const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true })
    const width = pdf.internal.pageSize.getWidth() - 2 * MARGIN
    const scale = width / CONTENT_WIDTH
    const pageHeight = Math.floor((pdf.internal.pageSize.getHeight() - 2 * MARGIN) / scale)
    let y = 0
    for (const height of pageHeights(container, pageHeight)) {
      // Bound each canvas to one page so long notes never require a document-sized bitmap.
      const canvas = await html2canvas(container, { y, height, scale: 2, useCORS: true, logging: false })
      if (y > 0) pdf.addPage()
      pdf.addImage(canvas, 'PNG', MARGIN, MARGIN, width, height * scale)
      y += height
    }
    return pdf.output('blob')
  } finally {
    probeStyle.remove()
    frame.remove()
  }
}

export async function generatePdfFromMarkdown(title: string, markdown: string): Promise<Blob> {
  const { noteMarkdownToEditorHtml } = await import('@overlay/app-core/note-markdown')
  return generatePdfFromHtml(title, noteMarkdownToEditorHtml(markdown))
}
