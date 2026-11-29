import type { ExtensionPageMessage, ActiveControl, PendingAsk } from './messages'
import type { SiteDecision } from './background/sites'

const send = (message: ExtensionPageMessage) => { void chrome.runtime.sendMessage(message) }

const STYLE = `
  .overlay-control { --ui:#fff; --text:#1a1a1a; --muted:#6b6b6b; --line:#e5e5e5; --hover:#f4f4f4; --primary:#1a1a1a; --on:#fff; --accent:#188038;
    font:13px/1.4 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif; color:var(--text); background:var(--ui);
    border-bottom:1px solid var(--line); padding:10px 12px; display:flex; flex-wrap:wrap; align-items:center; gap:8px }
  .overlay-control[hidden] { display:none }
  @media (prefers-color-scheme: dark) { .overlay-control { --ui:#262626; --text:#ededed; --muted:#a3a3a3; --line:#3a3a3a; --hover:#303030; --primary:#3a3a3a; --on:#f5f5f5; --accent:#81c995 } }
  .overlay-control .message { flex:1 1 180px; min-width:0; overflow-wrap:anywhere } .overlay-control b { font-weight:600 }
  .overlay-control small { display:block; color:var(--muted); font-size:12px }
  .overlay-control .dot { width:6px; height:6px; border-radius:50%; background:var(--accent); flex:none }
  .overlay-control button { font:inherit; font-size:12px; border-radius:8px; padding:5px 10px; border:1px solid var(--line); background:transparent; color:var(--text); cursor:pointer }
  .overlay-control button:hover { background:var(--hover) } .overlay-control button:focus-visible { outline:2px solid var(--accent); outline-offset:1px }
  .overlay-control .primary { background:var(--primary); color:var(--on); border-color:var(--primary) } .overlay-control .primary:hover { background:var(--primary); opacity:.9 }`

function element(tag: string, className = '', text = ''): HTMLElement {
  const created = document.createElement(tag)
  if (className) created.className = className
  created.textContent = text
  return created
}

function button(text: string, className: string, run: () => void): HTMLElement {
  const created = element('button', className, text)
  created.addEventListener('click', run)
  return created
}

/**
 * The extension's own approval and Stop controls, in the side panel and on its approval page. Web pages cannot draw
 * here or frame these pages, so this is where every site can be allowed. `onChange` reports what is showing.
 */
export function mountControlBar(
  parent: HTMLElement,
  options: { tabId?: () => number | undefined; onChange?: (showing: boolean) => void } = {},
): void {
  const style = element('style', '', STYLE)
  const bar = element('div', 'overlay-control')
  bar.hidden = true
  document.head.append(style)
  parent.prepend(bar)

  const render = async () => {
    const { ask, active } = await chrome.storage.session.get({ ask: null, active: null }) as { ask: PendingAsk | null; active: ActiveControl | null }
    // The approval page shows only what its own tab is waiting for.
    const mine = !options.tabId || ask?.tabId === options.tabId()
    const shown = ask && mine ? ask : null
    if (shown) {
      const answer = (decision: SiteDecision) => () => send({ type: 'ask.answer', id: shown.id, decision })
      const message = element('div', 'message')
      message.append(`${shown.agentName} wants to use `, element('b', '', shown.site), element('small', '', 'It can read and act on this site in its own tabs.'))
      bar.setAttribute('role', 'alertdialog')
      bar.replaceChildren(message, button('Don’t allow', '', answer('deny')), button('Allow once', '', answer('once')),
        button('Always allow', 'primary', answer('always')))
    } else if (active && !options.tabId) {
      bar.removeAttribute('role')
      bar.replaceChildren(element('span', 'dot'), element('div', 'message', `${active.agentName} is using your browser`),
        button('Stop', '', () => send({ type: 'control.stop' })))
    }
    bar.hidden = !shown && !(active && !options.tabId)
    options.onChange?.(Boolean(shown))
  }
  chrome.storage.session.onChanged.addListener((changes) => { if (changes.ask || changes.active) void render() })
  void render()
}
