/**
 * The editor's live preview of an unsaved app. A `blob:` or `srcdoc` frame would inherit the app shell's policy, whose
 * nonce-only scripts block the draft's inline scripts in production. So the frame loads this small page from
 * `/api/v1/apps/preview`, which carries the same sandbox policy as a saved app, and the editor posts it the draft.
 */
export const APP_DRAFT_MESSAGE = 'overlay-app-draft'

/** Writes the first draft its parent posts into its own document, so the draft runs under this page's policy. */
export const APP_DRAFT_PREVIEW_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>App preview</title></head><body><script>
addEventListener('message', function onDraft(event) {
  if (event.source !== parent || !event.data || event.data.type !== '${APP_DRAFT_MESSAGE}' || typeof event.data.html !== 'string') return
  removeEventListener('message', onDraft)
  document.open(); document.write(event.data.html); document.close()
})
</script></body></html>`
