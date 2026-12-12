/** What to draw over an agent's tab. `null` removes everything. */
export type PageUi = { agentName: string; ask: { id: string; site: string } | null; /** The side panel is open beside this tab. */ panelOpen: boolean } | null

/**
 * Draws the border, its "is working here" label with Stop, and the bar that asks about the page's own site.
 * Injected into the isolated world, so it must stay self-contained. The closed shadow root keeps the page out,
 * `isTrusted` ignores clicks a page makes itself, and the bar ignores clicks in its first moments so a page cannot
 * time a double click into it. A page can still draw over it, so it can only ever allow that page's own site;
 * every other site is asked about on the extension's own page (`agent-tab.html`).
 */
export function drawPageUi(ui: PageUi): void {
  const world = globalThis as typeof globalThis & { __overlayUi?: HTMLElement }
  world.__overlayUi?.remove()
  world.__overlayUi = undefined
  if (!ui) return
  // `siteOf`, repeated because this is injected: the page may have changed since the extension checked it.
  const pageHost = location.host.replace(/^www\./, '')
  const ask = ui.ask?.site === (location.protocol === 'http:' ? `http://${pageHost}` : pageHost) ? ui.ask : null

  const host = document.createElement('div')
  // Inline `!important` beats any rule the page's own style sheets can set.
  host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;width:auto!important;height:auto!important;'
    + 'margin:0!important;padding:0!important;border:0!important;background:none!important;overflow:visible!important;'
    + 'display:block!important;visibility:visible!important;opacity:1!important;pointer-events:none!important;z-index:2147483647!important'
  const root = host.attachShadow({ mode: 'closed' })
  const style = document.createElement('style')
  style.textContent = `
    :host { --ui:#fff; --text:#1a1a1a; --muted:#6b6b6b; --line:#e5e5e5; --hover:#f4f4f4; --primary:#1a1a1a; --on:#fff; --accent:#188038 }
    @media (prefers-color-scheme: dark) { :host { --ui:#262626; --text:#ededed; --muted:#a3a3a3; --line:#3a3a3a; --hover:#303030; --primary:#3a3a3a; --on:#f5f5f5; --accent:#81c995 } }
    * { box-sizing:border-box }
    .edge { position:fixed; inset:0; border:4px solid #188038; box-shadow:inset 0 0 18px rgba(24,128,56,.35) }
    .box { position:fixed; left:50%; transform:translateX(-50%); display:flex; align-items:center; gap:10px; pointer-events:auto;
      font:13px/1.4 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif; color:var(--text); background:var(--ui);
      border:1px solid var(--line); box-shadow:0 8px 30px rgba(0,0,0,.14) }
    .ask { top:46px; width:min(660px,calc(100% - 32px)); border-radius:12px; padding:10px 10px 10px 14px; flex-wrap:wrap }
    .label { top:0; height:34px; max-width:calc(100% - 32px); gap:6px; padding:0 6px 2px 14px; border:0; border-radius:0 0 12px 12px; background:#188038; color:#fff; white-space:nowrap }
    .label span { overflow:hidden; text-overflow:ellipsis; font-weight:500; margin-right:4px }
    .label button { flex:none; padding:3px 9px; border:0; border-radius:7px; background:rgba(255,255,255,.18); color:#fff }
    .label button:hover { background:rgba(255,255,255,.28) } .label button:focus-visible { outline-color:#fff }
    .message { flex:1; min-width:200px; overflow-wrap:anywhere } b { font-weight:600 }
    small { display:block; color:var(--muted); font-size:12px }
    button { font:inherit; font-size:12px; border-radius:8px; padding:5px 10px; border:1px solid var(--line); background:transparent; color:var(--text); cursor:pointer }
    button:hover { background:var(--hover) } button:focus-visible { outline:2px solid var(--accent); outline-offset:1px }
    .primary { background:var(--primary); color:var(--on); border-color:var(--primary) } .primary:hover { background:var(--primary); opacity:.9 }`
  const make = (tag: string, className = '', text = '') => {
    const element = document.createElement(tag)
    if (className) element.className = className
    element.textContent = text
    return element
  }
  const shownAt = performance.now()
  const button = (text: string, className: string, guarded: boolean, message: unknown) => {
    const element = make('button', className, text)
    element.addEventListener('click', (event) => {
      if (!event.isTrusted || (guarded && performance.now() - shownAt < 700)) return
      void chrome.runtime.sendMessage(message)
    })
    return element
  }

  root.append(style, make('div', 'edge'))
  const label = make('div', 'box label')
  label.append(make('span', '', ask ? `${ui.agentName} is waiting for you` : `${ui.agentName} is working here`))
  // Chrome opens a side panel only for a click, so a tab the agent opened offers one.
  if (!ui.panelOpen) label.append(button('Open chat', '', false, { type: 'page.panel.open' }))
  label.append(button('Stop', '', false, { type: 'page.control.stop' }))
  root.append(label)
  if (ask) {
    const { id, site } = ask
    const bar = make('div', 'box ask')
    bar.setAttribute('role', 'alertdialog')
    const message = make('div', 'message')
    message.append(`${ui.agentName} wants to use `, make('b', '', site), make('small', '', 'It can see, read and act on this site with your sign-ins.'))
    const answer = (decision: string) => ({ type: 'page.ask.answer', id, decision })
    bar.append(message, button('Don’t allow', '', true, answer('deny')), button('Allow once', '', true, answer('once')),
      button('Always allow', 'primary', true, answer('always')))
    root.append(bar)
  }
  document.documentElement.append(host)
  world.__overlayUi = host
}
