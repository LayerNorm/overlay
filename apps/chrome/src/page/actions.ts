/** What the page side of an action receives. Plain data: it crosses into the page's isolated world. */
export type PageCommand =
  | { action: 'snapshot' }
  | { action: 'read_text' }
  | { action: 'click'; ref: string; confirm?: boolean }
  | { action: 'type'; ref: string; text: string; submit?: boolean }
  | { action: 'select'; ref: string; value: string }
  | { action: 'press'; keys: string; ref?: string }
  | { action: 'hover'; ref: string }
  | { action: 'scroll'; direction: string; amount: number }
  | { action: 'has_text'; text: string }

export type PageResult = { ok: true; result: Record<string, unknown> } | { ok: false; code: string; message: string }

/**
 * Runs one action in the page. Injected into the extension's isolated world, so it must stay self-contained.
 *
 * - `expectedOrigin` is the origin the person allowed. The page may have moved since that was checked, so it is
 *   checked again here, in the document that is acted on.
 * - Refs live in this isolated world, never in attributes, so a page cannot point one at another element. They start
 *   with a value unique to this document, so a ref from an earlier page can never match.
 */
export function runPageAction(expectedOrigin: string, command: PageCommand): PageResult {
  const fail = (code: string, message: string): PageResult => ({ ok: false, code, message })
  if (location.origin !== expectedOrigin) return fail('page_changed', 'The page moved to another site, so nothing was done. Take a new snapshot.')

  type Refs = { prefix: string; next: number; byRef: Map<string, WeakRef<Element>>; byElement: WeakMap<Element, string> }
  const world = globalThis as typeof globalThis & { __overlayRefs?: Refs }
  // Not `randomUUID`, which plain http pages do not have.
  const refs = world.__overlayRefs ??= { prefix: crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36), next: 1, byRef: new Map(), byElement: new WeakMap() }

  const clean = (value: string | null | undefined, max = 300) => (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
  const EDITABLE = '[contenteditable]:not([contenteditable="false" i]), [role="textbox"], [role="searchbox"], textarea'
  /** In something the person writes in: what they wrote is theirs, like a field's value. */
  const inEditable = (element: Element | null) => document.designMode === 'on'
    || (element instanceof HTMLElement && element.isContentEditable) || Boolean(element?.closest(EDITABLE))
  /** An element's text without anything editable in it. */
  const textOf = (element: Element | null) => {
    if (!element || inEditable(element)) return ''
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let text = ''
    while (walker.nextNode()) if (!inEditable(walker.currentNode.parentElement)) text += walker.currentNode.nodeValue ?? ''
    return text
  }
  /** `innerText` without anything editable. Changes nothing in the page, so it cannot take focus or be noticed. */
  const visibleText = (element: HTMLElement | null) => {
    if (!element || inEditable(element)) return ''
    if (!element.querySelector(EDITABLE)) return element.innerText
    let text = ''
    const read = (node: Node) => {
      if (node instanceof Text) {
        if (node.parentElement && getComputedStyle(node.parentElement).visibility === 'visible') text += (node.nodeValue ?? '').replace(/\s+/g, ' ')
        return
      }
      if (!(node instanceof Element) || node.matches('script, style, noscript, template, input, select') || inEditable(node)) return
      if (node.tagName === 'BR') { text += '\n'; return }
      const { display } = getComputedStyle(node)
      if (display === 'none') return
      const block = !display.startsWith('inline') && display !== 'contents'
      if (block) text += '\n'
      node.childNodes.forEach(read)
      if (block) text += '\n'
    }
    read(element)
    return text.replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  }
  const labelsOf = (element: Element) => 'labels' in element
    ? [...((element as HTMLInputElement).labels ?? [])].map(textOf).join(' ') : ''
  const labelledBy = (element: Element) => (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
    .map((id) => textOf(document.getElementById(id))).join(' ')
  const isField = (element: Element): element is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
    element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement
  const isButtonInput = (element: Element) => element instanceof HTMLInputElement && ['button', 'submit', 'reset', 'image'].includes(element.type)
  /** Never a field's value: what the person typed is theirs. A button's value is its label. */
  const nameOf = (element: Element) => clean(element.getAttribute('aria-label')) || clean(labelledBy(element)) || clean(labelsOf(element))
    || (isButtonInput(element) ? clean((element as HTMLInputElement).value) : '')
    || (isField(element) ? '' : clean(visibleText(element as HTMLElement)))
    || clean(element.getAttribute('title')) || clean(element.getAttribute('placeholder')) || clean(element.getAttribute('alt')) || clean(element.getAttribute('name'))

  /** Passwords, one-time codes, and card or bank details, whatever the server asked for. */
  const sensitive = (element: Element | null): boolean => {
    const field = element?.closest('input, textarea, select, [contenteditable]')
    if (!field) return false
    if (field instanceof HTMLInputElement && field.type === 'password') return true
    const autocomplete = (field.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/)
    if (autocomplete.some((token) => token.startsWith('cc-') || ['current-password', 'new-password', 'one-time-code'].includes(token))) return true
    const words = [field.getAttribute('name'), field.id, field.getAttribute('placeholder'), field.getAttribute('aria-label'), labelsOf(field), labelledBy(field)]
      .join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').toLowerCase()
    return /pass ?(word|code|phrase)|\bpin\b|\botp\b|one ?time|verification code|security code|auth(entication)? code|2fa|card ?(number|no\b|num\b)|credit ?card|debit ?card|\bcc ?num|\bcv[cv]2?\b|\biban\b|routing|sort ?code|account ?(number|no\b|num\b)|bank ?account|social security|\bssn\b/.test(words)
  }
  const refuseSensitive = () => fail('sensitive_field',
    'This is a password, one-time code or payment field, which agents never fill in. Ask the person to do this step themselves.')

  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) !== 0
  }
  const inView = (element: Element) => {
    const rect = element.getBoundingClientRect()
    return rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth
  }
  const refFor = (element: Element) => {
    let ref = refs.byElement.get(element)
    if (!ref) {
      ref = `${refs.prefix}-${refs.next++}`
      refs.byElement.set(element, ref)
      refs.byRef.set(ref, new WeakRef(element))
    }
    return ref
  }
  const find = (ref: string): HTMLElement | null => {
    const element = refs.byRef.get(ref)?.deref()
    return element instanceof HTMLElement && element.isConnected && visible(element) ? element : null
  }
  const stale = () => fail('stale_browser_ref', 'That element is gone, so nothing was done. Take a new snapshot and use its refs.')
  const page = () => ({ url: location.href, title: clean(document.title) })

  if (command.action === 'snapshot') {
    const elements = [...document.querySelectorAll('a[href],button,input,textarea,select,summary,[role],[tabindex],[contenteditable="true"]')]
      .filter((element) => visible(element) && inView(element)).slice(0, 200)
      .map((element) => {
        const rect = element.getBoundingClientRect()
        const kind = element.getAttribute('role') || (element instanceof HTMLInputElement ? `input ${element.type}` : element.tagName.toLowerCase())
        return {
          ref: refFor(element), role: sensitive(element) ? `${kind} (only the person can fill this in)` : kind, name: nameOf(element),
          bbox: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
        }
      })
    const media = [...document.querySelectorAll('video, audio')].filter((item) => item.tagName === 'AUDIO' || visible(item)).slice(0, 5)
      .map((item) => item as HTMLMediaElement)
      .map((item) => ({ kind: item.tagName.toLowerCase(), paused: item.paused, muted: item.muted || item.volume === 0, currentTime: Math.round(item.currentTime) }))
    return { ok: true, result: { ...page(), text: visibleText(document.body).slice(0, 20_000), elements, media } }
  }
  if (command.action === 'read_text') {
    const main = document.querySelector<HTMLElement>('main, article, [role="main"]')
    const text = visibleText(main).trim() || visibleText(document.body)
    return { ok: true, result: { ...page(), text: text.slice(0, 20_000) } }
  }
  if (command.action === 'has_text') {
    return { ok: true, result: { found: visibleText(document.body).toLowerCase().includes(command.text.toLowerCase()) } }
  }
  if (command.action === 'scroll') {
    const step = command.amount * 100
    const [x, y] = ({ up: [0, -step], down: [0, step], left: [-step, 0], right: [step, 0] } as Record<string, [number, number]>)[command.direction] ?? [0, 0]
    window.scrollBy({ left: x, top: y, behavior: 'instant' })
    return { ok: true, result: page() }
  }

  if (command.action === 'press') {
    const target = command.ref ? find(command.ref) : document.activeElement instanceof HTMLElement ? document.activeElement : document.body
    if (!target) return stale()
    if (sensitive(target)) return refuseSensitive()
    if (command.ref) target.focus()
    const key = command.keys === 'Space' ? ' ' : command.keys
    const init = { key, code: command.keys, bubbles: true, cancelable: true, composed: true }
    const proceed = target.dispatchEvent(new KeyboardEvent('keydown', init))
    target.dispatchEvent(new KeyboardEvent('keyup', init))
    const submits = proceed && key === 'Enter' && target instanceof HTMLInputElement && target.form !== null
    if (submits) target.form!.requestSubmit()
    // Chrome does nothing itself for a simulated key, so unless the page took it, only the page's own code heard it.
    return { ok: true, result: { ...page(), ...(proceed && !submits ? { keyOnly: true } : {}) } }
  }

  const element = find(command.ref)
  if (!element) return stale()
  const label = nameOf(element)
  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  const rect = element.getBoundingClientRect()
  const point = { bubbles: true, cancelable: true, composed: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }

  if (command.action === 'hover') {
    for (const type of ['pointerover', 'mouseover', 'mousemove']) element.dispatchEvent(new MouseEvent(type, point))
    return { ok: true, result: { ...page(), label } }
  }
  if (command.action === 'click') {
    // The button that would be activated, so a risky button cannot be reached through an icon inside it.
    const control = element.closest<HTMLElement>('button, a[href], input, [role="button"]') ?? element
    const submits = (control instanceof HTMLButtonElement || control instanceof HTMLInputElement)
      && (control.type === 'submit' || control.type === 'image') && control.form !== null
    const risky = /\b(post|tweet|reply|repost|send|publish|share|buy|pay|purchase|order|checkout|delete|remove|confirm|submit|subscribe|unsubscribe|follow|unfollow|transfer)\b/i
    if (command.confirm !== true && (submits || risky.test(nameOf(control)))) {
      return fail('approval_required', `“${label.slice(0, 80)}” may send, buy, post or delete something. Call click again with confirm: true so the person can approve it.`)
    }
    element.dispatchEvent(new PointerEvent('pointerdown', point))
    element.dispatchEvent(new MouseEvent('mousedown', point))
    element.focus()
    element.dispatchEvent(new PointerEvent('pointerup', point))
    element.dispatchEvent(new MouseEvent('mouseup', point))
    // A link to a new tab: let the page handle the click, then have the extension open the tab, so it is certain whose
    // tab it is. The listener hears only this click, since `click()` runs to its end before returning.
    let opens: string | undefined
    const link = element.closest<HTMLAnchorElement | HTMLAreaElement>('a[href], area[href]')
    const target = (link?.getAttribute('target') ?? document.querySelector('base[target]')?.getAttribute('target') ?? '').toLowerCase()
    const onClick = (event: Event) => {
      if (event.isTrusted || event.defaultPrevented || !link || !/^https?:$/.test(link.protocol)) return
      event.preventDefault()
      opens = link.href
    }
    const newTab = link !== null && !['', '_self', '_top', '_parent'].includes(target)
    if (newTab) window.addEventListener('click', onClick)
    try { element.click() } finally { window.removeEventListener('click', onClick) }
    return { ok: true, result: { ...page(), label, ...(opens ? { opens } : {}) } }
  }

  if (sensitive(element)) return refuseSensitive()
  const changed = () => {
    element.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }
  if (command.action === 'select') {
    if (!(element instanceof HTMLSelectElement)) return fail('not_a_select', 'That element is not a drop-down list. Click it instead.')
    const option = [...element.options].find((item) => item.value === command.value || clean(item.label) === clean(command.value))
    if (!option) return fail('no_such_option', `No such option. Options: ${[...element.options].slice(0, 30).map((item) => clean(item.label, 60)).join(', ')}`)
    element.value = option.value
    changed()
    return { ok: true, result: { ...page(), label } }
  }
  element.focus()
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    // The prototype's setter: frameworks such as React replace the element's own to track changes.
    const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, command.text)
    changed()
  } else if (element.isContentEditable) {
    document.getSelection()?.selectAllChildren(element)
    document.execCommand('insertText', false, command.text)
  } else {
    return fail('not_a_text_field', 'That element does not take text.')
  }
  let keyOnly = false
  if (command.submit) {
    const init = { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, composed: true }
    const proceed = element.dispatchEvent(new KeyboardEvent('keydown', init))
    element.dispatchEvent(new KeyboardEvent('keyup', init))
    const form = element instanceof HTMLInputElement ? element.form : null
    if (proceed && form) form.requestSubmit()
    keyOnly = proceed && !form
  }
  return { ok: true, result: { ...page(), label, ...(keyOnly ? { keyOnly } : {}) } }
}
