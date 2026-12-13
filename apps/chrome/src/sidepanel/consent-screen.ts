import { hasConsent, readAnswer } from '../consent'
import type { ExtensionPageMessage } from '../messages'

const PRIVACY_URL = 'https://overlay.works/privacy'
/** A new screen ignores answers briefly, so a click meant for something else never becomes one. */
const ANSWER_DELAY_MS = 700

// Lucide icons: globe, file-plus-2 and mouse-pointer-2. The extension bundles no icon package.
const ICONS = {
  globe: ['M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20', 'M2 12h20', 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0'],
  file: ['M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4', 'M14 2v4a2 2 0 0 0 2 2h4', 'M3 15h6', 'M6 12v6'],
  pointer: ['M4.037 4.688a.495.495 0 0 1 .651-.651l16 6.5a.5.5 0 0 1-.063.947l-6.124 1.58a2 2 0 0 0-1.438 1.435l-1.579 6.126a.5.5 0 0 1-.947.063z'],
}

// Raise CONSENT_VERSION in `consent.ts` when what is read, or who receives it, changes here.
const USES: Array<[keyof typeof ICONS, string, string]> = [
  ['globe', 'The tab you’re on', 'Its title and address, when you send a message in your own chats or one-to-one agent threads. You’ll see them first and can remove them.'],
  ['file', 'Pages you add', 'Their title, address, text and any selection, uploaded as soon as you choose Add this page.'],
  ['pointer', 'Sites agents use', 'Pages agents open, and the tab you’re on when you ask for help with it, including pictures of them. Only on sites you allow. Agreeing turns this on and connects Overlay Desktop on this Mac so you can run and resume local threads here. Local agents can also use Chrome.'],
]

const STYLE = `
  .overlay-consent { --bg:#fafafa; --text:#0a0a0a; --muted:#71717a; --primary:#dddce2; --primary-hover:#d4d3da; --secondary:#e9e9ec; --secondary-hover:#e1e1e5; --line:#dcdce0;
    position:fixed; inset:0; z-index:2; overflow-y:auto; background:var(--bg); color:var(--text);
    font:13px/1.6 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif }
  @media (prefers-color-scheme: dark) { .overlay-consent { --bg:#09090b; --text:#fafafa; --muted:#a1a1aa; --primary:#3f3f46; --primary-hover:#4a4a52; --secondary:#27272a; --secondary-hover:#323237; --line:#303035 } }
  .overlay-consent main { box-sizing:border-box; display:flex; flex-direction:column; justify-content:center; min-height:100%; max-width:400px; margin:0 auto; padding:24px }
  .overlay-consent .mark { width:28px; height:28px; background:currentColor; mask:url(icons/mark.svg) center/contain no-repeat }
  .overlay-consent h1 { margin:16px 0 0; font-size:18px; font-weight:500; line-height:1.5; outline:none }
  .overlay-consent p { margin:6px 0 0; color:var(--muted) }
  .overlay-consent ul { display:flex; flex-direction:column; gap:16px; list-style:none; margin:20px 0 0; padding:0 }
  .overlay-consent li { display:flex; gap:12px } .overlay-consent li p { margin-top:2px }
  .overlay-consent h2 { margin:0; font-size:14px; font-weight:500; line-height:20px }
  .overlay-consent svg { flex:none; width:16px; height:16px; margin-top:2px; fill:none; stroke:var(--muted); stroke-width:1.75; stroke-linecap:round; stroke-linejoin:round }
  .overlay-consent .answers { display:flex; flex-direction:column; gap:8px; margin-top:24px }
  .overlay-consent button { height:36px; border:1px solid var(--line); border-radius:8px; background:var(--secondary); color:var(--text); font:inherit; font-size:14px; font-weight:500; cursor:pointer }
  .overlay-consent button:hover { background:var(--secondary-hover) }
  .overlay-consent button.primary { background:var(--primary); border-color:var(--primary) } .overlay-consent button.primary:hover { background:var(--primary-hover) }
  .overlay-consent button:focus-visible, .overlay-consent a:focus-visible { outline:2px solid var(--muted); outline-offset:2px }
  .overlay-consent .note { margin-top:12px; font-size:12px; text-align:center }
  .overlay-consent a { color:var(--text); font-weight:500; text-decoration:none } .overlay-consent a:hover { text-decoration:underline }`

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag)
  created.textContent = text
  if (className) created.className = className
  return created
}

function icon(name: keyof typeof ICONS): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of ICONS[name]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

function draw(answer: (agreed: boolean) => void): { screen: HTMLElement; heading: HTMLElement } {
  const screen = element('div', '', 'overlay-consent')
  screen.setAttribute('role', 'dialog')
  screen.setAttribute('aria-modal', 'true')
  screen.setAttribute('aria-labelledby', 'overlay-consent-title')
  const main = element('main')
  const heading = element('h1', 'What Overlay can see in Chrome')
  heading.id = 'overlay-consent-title'
  heading.tabIndex = -1
  const list = element('ul')
  for (const [name, title, text] of USES) {
    const item = element('li')
    const words = element('div')
    words.append(element('h2', title), element('p', text))
    item.append(icon(name), words)
    list.append(item)
  }
  // The buttons come after the text, not pinned over it, so nobody can agree without passing what they agree to.
  const answers = element('div', '', 'answers')
  const agree = element('button', 'Agree and share my tab', 'primary')
  const notNow = element('button', 'Not now')
  agree.addEventListener('click', () => answer(true))
  notNow.addEventListener('click', () => answer(false))
  answers.append(agree, notNow)
  const note = element('p', 'Not now keeps all three off. Change this anytime in Settings → Browser. ', 'note')
  const privacy = element('a', 'Privacy Policy')
  Object.assign(privacy, { href: PRIVACY_URL, target: '_blank', rel: 'noopener noreferrer' })
  note.append(privacy)
  main.append(
    element('div', '', 'mark'), heading,
    element('p', 'If you agree, Overlay and the AI and tool providers used for your requests can get the information below. It can include private details.'),
    list, answers, note,
  )
  screen.append(main)
  return { screen, heading }
}

/**
 * Shows the screen until the person answers here or in another window's side panel. `behind` is the app, which cannot
 * be used or focused meanwhile. Web pages cannot draw here or frame this page.
 */
function show(behind: HTMLElement | null): Promise<boolean> {
  return new Promise((resolve) => {
    const shownAt = Date.now()
    const focused = document.activeElement
    const style = element('style', STYLE)
    const finish = (answer: boolean) => {
      chrome.storage.onChanged.removeListener(onChanged)
      screen.remove()
      style.remove()
      behind?.removeAttribute('inert')
      if (focused instanceof HTMLElement) focused.focus()
      resolve(answer)
    }
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'consent' in changes) {
        void readAnswer().then((answer) => { if (answer !== null) finish(answer) })
      }
    }
    const { screen, heading } = draw((agreed) => {
      if (Date.now() - shownAt < ANSWER_DELAY_MS) return
      const message: ExtensionPageMessage = { type: 'consent.set', agreed }
      // Only what was really saved counts. Saying "Not now" twice changes nothing in storage, so `onChanged` is silent.
      void chrome.runtime.sendMessage(message).then(readAnswer).then((answer) => { if (answer !== null) finish(answer) })
    })
    chrome.storage.onChanged.addListener(onChanged)
    behind?.setAttribute('inert', '')
    document.head.append(style)
    document.body.append(screen)
    heading.focus()
  })
}

let showing: Promise<boolean> | null = null

/** Asks for consent unless the person already gave it. Several requests at once share one screen. */
export function requestConsent(behind: HTMLElement | null): Promise<boolean> {
  showing ??= hasConsent().then((agreed) => agreed || show(behind)).finally(() => { showing = null })
  return showing
}
