/** The part of the page a screenshot showed, so a position in it is used only while the page still shows the same part. */
export type ShotView = { width: number; height: number; scrollX: number; scrollY: number; documentId: string; dpr: number; zoom: number; left: number; top: number }
/** Something to act on: a ref from a snapshot, or a position in the window. */
export type PageTarget = { ref: string } | { x: number; y: number }

/** What the page side of an action receives. Plain data: it crosses into the page's isolated world. */
export type PageCommand =
  | { action: 'snapshot'; target?: string }
  | { action: 'read_text' }
  | { action: 'click'; at: PageTarget; view?: ShotView; confirm?: boolean }
  | { action: 'double_click'; at: PageTarget; view?: ShotView; confirm?: boolean }
  | { action: 'drag'; at: PageTarget; to: PageTarget; view?: ShotView; confirm?: boolean }
  | { action: 'upload'; ref: string; name: string; mimeType: string; contentsBase64: string }
  /** Hides the extension's own controls and covers private fields; `shot_end` puts everything back. */
  | { action: 'shot_start' }
  | { action: 'shot_end' }
  | { action: 'type'; ref: string; text: string; submit?: boolean }
  | { action: 'select'; ref: string; value: string }
  | { action: 'press'; keys: string; ref?: string }
  | { action: 'hover'; at: PageTarget; view?: ShotView }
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
export function runPageAction(expectedOrigin: string, command: PageCommand): PageResult | Promise<PageResult> {
  const fail = (code: string, message: string): PageResult => ({ ok: false, code, message })
  type Shot = { covers: HTMLElement; view: ShotView }
  const own = globalThis as typeof globalThis & { __overlayUi?: HTMLElement; __overlayShot?: Shot }
  /** Taken down first, whatever site the tab shows now, so nothing stays covered. */
  const endShot = () => {
    const shot = own.__overlayShot
    own.__overlayShot = undefined
    shot?.covers.remove()
    own.__overlayUi?.style.setProperty('visibility', 'visible', 'important')
    return shot
  }
  const finished = command.action === 'shot_end' ? endShot() : undefined
  if (location.origin !== expectedOrigin) return fail('page_changed', 'The page moved to another site, so nothing was done. Take a new snapshot.')

  type Refs = { observed?: Map<string, { name: string; rect: string; view: ShotView; time: number }>; prefix: string; next: number; byRef: Map<string, WeakRef<Element>>; byElement: WeakMap<Element, string> }
  const world = globalThis as typeof globalThis & { __overlayRefs?: Refs }
  // Not `randomUUID`, which plain http pages do not have.
  const refs: Refs = world.__overlayRefs ??= { prefix: crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36), next: 1, byRef: new Map(), byElement: new WeakMap() }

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
    .map((id) => textOf((element.getRootNode() as Document | ShadowRoot).getElementById(id))).join(' ')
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
    return sensitiveWords([field.getAttribute('name'), field.id, field.getAttribute('placeholder'), field.getAttribute('aria-label'), labelsOf(field), labelledBy(field)])
  }
  const sensitiveWords = (names: Array<string | null>) => {
    const words = names.join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').toLowerCase()
    return /pass ?(word|code|phrase)|\bpin\b|\botp\b|one ?time|verification code|security code|auth(entication)? code|2fa|card ?(number|no\b|num\b)|credit ?card|debit ?card|\bcc ?num|\bcv[cv]2?\b|\biban\b|routing|sort ?code|account ?(number|no\b|num\b)|bank ?account|social security|\bssn\b/.test(words)
  }
  const refuseSensitive = () => fail('sensitive_field',
    'This is a password, one-time code or payment field, which agents never fill in. Ask the person to do this step themselves.')

  const isFileField = (element: Element | null): element is HTMLInputElement => element instanceof HTMLInputElement && element.type === 'file'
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
    const saved = refs.observed?.get(ref)
    // A targeted ref cannot fall back to the weaker ordinary-ref lookup after another observation.
    if (ref.startsWith('target-') && !saved) return null
    if (saved && (!element || Date.now() - saved.time > 120_000 || !sameView(saved.view)
      || nameOf(element) !== saved.name || JSON.stringify(element.getBoundingClientRect()) !== saved.rect)) return null
    return element instanceof HTMLElement && element.isConnected && (visible(element) || isFileField(element)) ? element : null
  }
  const stale = () => fail('stale_browser_ref', 'That element is gone, so nothing was done. Take a new snapshot and use its refs.')
  const page = () => ({ url: location.href, title: clean(document.title) })
  const view = (): ShotView => ({ width: innerWidth, height: innerHeight, scrollX, scrollY,
    documentId: refs.prefix, dpr: devicePixelRatio, zoom: visualViewport?.scale ?? 1,
    left: visualViewport?.offsetLeft ?? 0, top: visualViewport?.offsetTop ?? 0 })
  // Value by value: Chrome reorders an object's keys on the way here.
  const sameView = (shown: ShotView) => {
    const now = view()
    return (Object.keys(now) as Array<keyof ShotView>).every((key) => shown[key] === now[key])
  }
  const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })

  if (command.action === 'shot_end') {
    if (!finished || !sameView(finished.view)) return fail('page_changed', 'The page moved while the picture was taken, so it was thrown away. Try again.')
    return { ok: true, result: { ...page(), view: finished.view } }
  }
  if ((command.action === 'snapshot' || command.action === 'read_text') && document.contentType === 'application/pdf') {
    return fail('pdf_page', 'This tab shows a PDF, whose text cannot be read here. Use screenshot to see the page on screen. '
      + 'To see another page, call new_tab with the same address ending in #page=2&view=Fit (or any page number), then screenshot.')
  }
  if (command.action === 'shot_start') {
    endShot()
    const covers = document.createElement('div')
    covers.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important'
    const root = covers.attachShadow({ mode: 'closed' })
    const hidden: Element[] = []
    const mask = (tree: Document | ShadowRoot) => {
      for (const node of tree.querySelectorAll('*')) {
        if (node.matches('iframe') || (node.matches('input, textarea, select, [contenteditable]') && sensitive(node))) hidden.push(node)
        if (node.shadowRoot) mask(node.shadowRoot)
      }
    }
    mask(document)
    for (const element of hidden) {
      const rect = element.getBoundingClientRect()
      const cover = document.createElement('div')
      cover.style.cssText = `position:fixed;background:#8a8a8a;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`
      root.append(cover)
    }
    document.documentElement.append(covers)
    own.__overlayUi?.style.setProperty('visibility', 'hidden', 'important')
    own.__overlayShot = { covers, view: view() }
    // Until the covers are painted. A window behind others paints no frames, so this does not wait for them for long.
    return Promise.race([new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)) }), pause(250)])
      .then((): PageResult => ({ ok: true, result: page() }))
  }

  if (command.action === 'snapshot') {
    const selector = 'a[href],button,input,textarea,select,summary,[role],[tabindex],[contenteditable="true"]'
    let candidates = [...document.querySelectorAll(selector)]
    let mode = 'dom'
    if (command.target) {
      for (const previous of refs.observed?.keys() ?? []) refs.byRef.delete(previous)
      refs.observed = undefined
      const wanted = clean(command.target).toLowerCase()
      const matches = (node: Element) => node instanceof HTMLElement && !node.closest('[inert],[aria-hidden="true"],:disabled')
        && visible(node) && inView(node) && !sensitive(node) && nameOf(node).toLowerCase() === wanted
      candidates = candidates.filter(matches)
      if (!candidates.length) {
        // The permission-free accessibility projection, not debugger access to Chrome's internal AX tree.
        mode = 'accessible'
        const visit = (root: Document | ShadowRoot) => {
          for (const node of root.querySelectorAll('*')) {
            if (node.matches(`${selector},[aria-label],[aria-labelledby],label,option`) && matches(node)) candidates.push(node)
            if (node.shadowRoot && !node.closest('[inert],[aria-hidden="true"]')) visit(node.shadowRoot)
          }
        }
        visit(document)
      }
      if (candidates.length !== 1) return { ok: true, result: { ...page(), mode: candidates.length ? 'handoff' : 'visual' } }
    }
    if (command.target) {
      const node = candidates[0]!
      const ref = `target-${refs.prefix}-${refs.next++}`
      refs.byRef.set(ref, new WeakRef(node))
      refs.observed = new Map([[ref, { name: nameOf(node), rect: JSON.stringify(node.getBoundingClientRect()), view: view(), time: Date.now() }]])
    }
    const elements = candidates
      // A file field is usually hidden behind a button, and `upload_file` needs its ref.
      .filter((element) => isFileField(element) || (visible(element) && inView(element))).slice(0, 200)
      .map((element) => {
        const rect = element.getBoundingClientRect()
        const kind = element.getAttribute('role') || (element instanceof HTMLInputElement ? `input ${element.type}` : element.tagName.toLowerCase())
        return {
          ref: command.target ? refs.observed!.keys().next().value : refFor(element), role: sensitive(element) ? `${kind} (only the person can fill this in)` : kind, name: nameOf(element),
          bbox: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
        }
      })
    const media = [...document.querySelectorAll('video, audio')].filter((item) => item.tagName === 'AUDIO' || visible(item)).slice(0, 5)
      .map((item) => item as HTMLMediaElement)
      .map((item) => ({ kind: item.tagName.toLowerCase(), paused: item.paused, muted: item.muted || item.volume === 0, currentTime: Math.round(item.currentTime) }))
    return { ok: true, result: { ...page(), ...(command.target ? { mode } : {}), text: visibleText(document.body).slice(0, 20_000), elements, media } }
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
    const before = [scrollX, scrollY]
    window.scrollBy({ left: x, top: y, behavior: 'instant' })
    // Many apps never scroll the page, only a panel inside it.
    let panel = scrollX === before[0] && scrollY === before[1] ? document.elementFromPoint(innerWidth / 2, innerHeight / 2) : null
    for (; panel; panel = panel.parentElement) {
      const was = [panel.scrollLeft, panel.scrollTop]
      panel.scrollBy({ left: x, top: y, behavior: 'instant' })
      if (panel.scrollLeft !== was[0] || panel.scrollTop !== was[1]) break
    }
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

  /** What is at a place in the window, inside open shadow roots too, and never the extension's own controls. */
  const elementAt = (x: number, y: number): Element | null => {
    let found: Element | null = null
    for (let root: DocumentOrShadowRoot | null = document; root;) {
      const hit: Element | undefined = root.elementsFromPoint(x, y).find((item) => item !== own.__overlayUi)
      if (!hit || hit === found) break
      found = hit
      root = hit.shadowRoot
    }
    return found
  }
  type Place = { element: Element; x: number; y: number; byPosition: boolean }
  const locate = (target: PageTarget): Place | PageResult => {
    if ('ref' in target) {
      const element = find(target.ref)
      if (!element) return stale()
      if (!refs.observed?.has(target.ref)) element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      const rect = element.getBoundingClientRect()
      const x = rect.left + rect.width / 2
      const y = rect.top + rect.height / 2
      if (refs.observed?.has(target.ref) && !element.contains(elementAt(x, y) ?? null)) return stale()
      return { element, x, y, byPosition: false }
    }
    const element = elementAt(target.x, target.y)
    if (!element) return fail('nothing_there', 'Nothing is at that position. Take a new screenshot.')
    if (element instanceof HTMLIFrameElement) {
      return fail('embedded_frame', 'That position is inside a frame from another page, which cannot be used. Ask the person to do this step, or open that page itself.')
    }
    return { element, ...target, byPosition: true }
  }
  const mouse = (place: { x: number; y: number }, buttons = 0) => ({
    bubbles: true, cancelable: true, composed: true, view: window, clientX: place.x, clientY: place.y,
    button: 0, buttons, detail: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true,
  })
  /** The button that would be activated, so a risky button cannot be reached through an icon inside it. */
  const controlOf = (element: Element) => element.closest<HTMLElement>('button, a[href], input, [role="button"]') ?? element
  const nameAt = (place: Place) => {
    const name = nameOf(controlOf(place.element))
    // A position can land on a large part of the page, whose text says nothing about what is clicked.
    const { element } = place
    const broad = controlOf(element) === element && !isField(element) && (name.length > 80 || element.querySelector('button, a[href], input, [role="button"]') !== null)
    return place.byPosition && broad ? '' : name
  }
  const risky = /\b(post|tweet|reply|repost|send|publish|share|buy|pay|purchase|order|checkout|delete|remove|trash|confirm|submit|subscribe|unsubscribe|follow|unfollow|transfer)\b/i
  const needsConfirm = (name: string) => fail('approval_required',
    `“${name.slice(0, 80)}” may send, buy, post or delete something. Call ${command.action} again with confirm: true so the person can approve it.`)

  if ('view' in command && command.view && !sameView(command.view)) {
    return fail('stale_screenshot', 'The page has scrolled or changed size since the last screenshot, so nothing was done. Take a new one.')
  }

  if (command.action === 'drag') {
    // Finding a ref may scroll the page, so a position is looked up first and then both ends move with their elements.
    const hold = (target: PageTarget) => {
      const end = locate(target)
      if ('ok' in end) return end
      const was = end.element.getBoundingClientRect()
      return () => {
        const now = end.element.getBoundingClientRect()
        return { ...end, x: end.x + now.left - was.left, y: end.y + now.top - was.top }
      }
    }
    const toFirst = 'ref' in command.at && !('ref' in command.to)
    const first = hold(toFirst ? command.to : command.at)
    if ('ok' in first) return first
    const second = hold(toFirst ? command.at : command.to)
    if ('ok' in second) return second
    const [from, to] = toFirst ? [second(), first()] : [first(), second()]
    if (sensitive(from.element) || sensitive(to.element)) return refuseSensitive()
    if (command.confirm !== true && risky.test(nameAt(to))) return needsConfirm(nameAt(to))
    const label = nameAt(from)
    const hadUi = own.__overlayUi !== undefined
    // Stop takes the extension's controls off the page, which is how a drag in progress hears about it.
    const stopped = () => document.hidden || (hadUi && own.__overlayUi === undefined)
    return (async (): Promise<PageResult> => {
      const steps = 12
      const path = Array.from({ length: steps }, (_, index) => {
        const part = (index + 1) / steps
        return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }
      })
      from.element.dispatchEvent(new PointerEvent('pointermove', mouse(from)))
      from.element.dispatchEvent(new PointerEvent('pointerdown', mouse(from, 1)))
      const pressed = from.element.dispatchEvent(new MouseEvent('mousedown', mouse(from, 1)))
      const item = pressed ? from.element.closest('[draggable="true"], a[href]:not([draggable="false"]), img:not([draggable="false"])') : null
      const dataTransfer = new DataTransfer()
      const dragEvent = (type: string, place: { x: number; y: number }) => new DragEvent(type, { ...mouse(place, 1), dataTransfer })
      if (item instanceof HTMLAnchorElement) dataTransfer.setData('text/uri-list', item.href)
      const native = item !== null && item.dispatchEvent(dragEvent('dragstart', from))
      const release = (place: { x: number; y: number }, target: Element) => {
        target.dispatchEvent(new PointerEvent('pointerup', mouse(place)))
        target.dispatchEvent(new MouseEvent('mouseup', mouse(place)))
      }
      let over: Element | null = null
      let accepted = false
      for (const [index, place] of path.entries()) {
        await pause(20)
        if (stopped()) {
          if (native) item.dispatchEvent(dragEvent('dragend', from))
          else from.element.dispatchEvent(new PointerEvent('pointercancel', mouse(place)))
          return fail('stopped_by_user', 'The person pressed Stop, so it was not dropped.')
        }
        const last = index === steps - 1
        const target = last && !to.byPosition ? to.element : elementAt(place.x, place.y) ?? document.documentElement
        if (!native) {
          target.dispatchEvent(new PointerEvent('pointermove', mouse(place, 1)))
          target.dispatchEvent(new MouseEvent('mousemove', mouse(place, 1)))
          if (last) {
            await pause(50)
            if (stopped()) return fail('stopped_by_user', 'Drag interrupted. Do not retry.')
            release(place, target)
          }
          continue
        }
        if (target !== over) {
          target.dispatchEvent(dragEvent('dragenter', place))
          over?.dispatchEvent(dragEvent('dragleave', place))
          over = target
        }
        // As in Chrome: a place takes a drop only if it cancels `dragover`.
        accepted = !target.dispatchEvent(dragEvent('dragover', place))
        if (last) {
          await pause(50)
          if (stopped()) return fail('stopped_by_user', 'Drag interrupted. Do not retry.')
          if (accepted) target.dispatchEvent(dragEvent('drop', place))
          item.dispatchEvent(dragEvent('dragend', place))
        }
      }
      return { ok: true, result: { ...page(), label, ...(native && !accepted ? { dropped: false } : {}) } }
    })()
  }

  const place = locate('at' in command ? command.at : { ref: command.ref })
  if ('ok' in place) return place
  if (sensitive(place.element)) return refuseSensitive()
  const point = mouse(place)
  if (command.action === 'hover') {
    for (const type of ['pointerover', 'pointermove']) place.element.dispatchEvent(new PointerEvent(type, point))
    for (const type of ['mouseover', 'mousemove']) place.element.dispatchEvent(new MouseEvent(type, point))
    return { ok: true, result: { ...page(), label: nameAt(place) } }
  }

  if (command.action === 'click' || command.action === 'double_click') {
    const { element } = place
    const control = controlOf(element)
    const label = nameAt(place)
    const submits = (control instanceof HTMLButtonElement || control instanceof HTMLInputElement)
      && (control.type === 'submit' || control.type === 'image') && control.form !== null
    if (command.confirm !== true && (submits || risky.test(label))) return needsConfirm(label)
    if ('ref' in command.at) refs.observed?.delete(command.at.ref)
    const down = mouse(place, 1)
    if (place.byPosition) {
      element.dispatchEvent(new PointerEvent('pointermove', point))
      element.dispatchEvent(new MouseEvent('mousemove', point))
    }
    element.dispatchEvent(new PointerEvent('pointerdown', down))
    element.dispatchEvent(new MouseEvent('mousedown', down))
    const focusable = place.byPosition
      ? element.closest<HTMLElement | SVGElement>('a[href], button, input, select, textarea, [tabindex], [contenteditable]') : element as HTMLElement
    focusable?.focus({ preventScroll: true })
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
    try {
      // A single dblclick notification, never two potentially consequential activations.
      if (command.action === 'double_click') element.dispatchEvent(new MouseEvent('dblclick', { ...point, detail: 2 }))
      // `click()` reports no position, which a canvas or a map needs.
      else if (place.byPosition || !(element instanceof HTMLElement)) element.dispatchEvent(new MouseEvent('click', point))
      else element.click()
    } finally { window.removeEventListener('click', onClick) }
    return { ok: true, result: { ...page(), label, ...(opens ? { opens } : {}) } }
  }

  // Everything below takes a ref, which `find` gives only for HTML elements.
  const element = place.element as HTMLElement
  const label = nameOf(element)
  if (sensitive(element)) return refuseSensitive()
  if (command.action === 'upload') {
    const bytes = Uint8Array.from(atob(command.contentsBase64), (character) => character.charCodeAt(0))
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([bytes], command.name, { type: command.mimeType }))
    // The field itself, its label, or the only one inside or just around the button or drop area.
    let field: HTMLInputElement | null = isFileField(element) ? element : element instanceof HTMLLabelElement && isFileField(element.control) ? element.control : null
    for (let around: Element | null = element, depth = 0; !field && around && around !== document.body && depth < 4; around = around.parentElement, depth++) {
      const fields = around.querySelectorAll<HTMLInputElement>('input[type="file"]')
      if (fields.length > 1) break
      field = fields[0] ?? null
    }
    if (field) {
      if (field.disabled) return fail('not_a_file_field', 'That file field is turned off on the page.')
      field.files = dataTransfer.files
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
      field.dispatchEvent(new Event('change', { bubbles: true }))
      return { ok: true, result: { ...page(), label } }
    }
    const drag = (type: string) => new DragEvent(type, { ...point, dataTransfer })
    element.dispatchEvent(drag('dragenter'))
    if (element.dispatchEvent(drag('dragover'))) {
      element.dispatchEvent(drag('dragleave'))
      return fail('not_a_file_field', 'That is not a file field or a drop area, so nothing was uploaded. Take a snapshot and use the ref of an “input file”.')
    }
    element.dispatchEvent(drag('drop'))
    return { ok: true, result: { ...page(), label } }
  }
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
