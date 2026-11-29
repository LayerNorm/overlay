import type { BrowserToolRequest, ChromeBrowserAction, LocalToolOutcome } from '../protocol'
import type { ActiveControl, PendingAsk } from '../messages'
import { runPageAction, type PageCommand, type PageResult } from '../page/actions'
import { drawPageUi, type PageUi } from '../page/ui'
import { refusedPage, siteAccess, siteOf, type SiteDecision } from './sites'
import { readLocal, readSession, updateSession, updateSites } from './store'

export class ActionError extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

const STOPPED = () => new ActionError('stopped_by_user', 'The person pressed Stop. Do not retry or continue in the browser. Tell them you stopped.')
const AGENT_TAB = () => chrome.runtime.getURL('agent-tab.html')
const IDLE_MS = 20_000
const LOAD_MS = 15_000

/** One call. `ended` is set the moment it is answered, so nothing it started can still act afterwards. */
type Call = BrowserToolRequest & { ended: boolean; /** `cleared` when it started. */ since: number }

function alive(call: Call): void {
  if (call.ended) throw STOPPED()
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Ends the call in progress: set while one runs. */
let interrupt: ((error: ActionError) => void) | null = null
/** Answers the approval being shown. `moved` means its tab left the site it was drawn on. */
let answerAsk: { id: string; resolve: (decision: SiteDecision | 'ended' | 'moved') => void } | null = null
/** Goes up every time control is taken away, so nothing that started before can bring it back. */
let cleared = 0
let idleTimer: ReturnType<typeof setTimeout> | undefined

async function draw(tabId: number, ui: PageUi): Promise<void> {
  // Pages Chrome will not let an extension draw on (its own pages, errors) have nothing to show it on.
  await chrome.scripting.executeScript({ target: { tabId }, func: drawPageUi, args: [ui] }).catch(() => undefined)
}

/**
 * Shows who is in control in the tab, the side panel (which watches this state) and the toolbar button. Does nothing
 * once its call has ended, or control has been taken away since `since`, so nothing can bring the controls back after Stop.
 */
async function show(active: ActiveControl | null, ask: PendingAsk | null, call?: Call, since = call?.since ?? cleared): Promise<void> {
  const stale = () => Boolean(call?.ended) || (active !== null && cleared !== since)
  const before = (await readSession()).active
  await updateSession(() => stale() ? {} : { active, ask })
  if (stale()) return
  await paint(before?.tabId)
  // Stop may have cleared the screen before the lines above finished drawing on it.
  if (stale()) await paint(active?.tabId)
}

/** Draws what is stored now, and clears `previous` when it is no longer the tab in use. */
async function paint(previous?: number | null): Promise<void> {
  const { active, ask } = await readSession()
  await chrome.action.setBadgeBackgroundColor({ color: '#188038' })
  await chrome.action.setBadgeText({ text: ask ? '!' : active ? '●' : '' })
  if (previous && previous !== active?.tabId) await draw(previous, null)
  if (active?.tabId) await draw(active.tabId, await pageUi(active, ask, active.tabId))
}

/** A question is drawn only in its own tab while that tab still shows its site; the page checks again when drawing. */
async function pageUi(active: ActiveControl, ask: PendingAsk | null, tabId: number): Promise<PageUi> {
  const asks = ask?.inPage && ask.tabId === tabId && siteOf((await getTab(tabId))?.url ?? '') === ask.site
  return { agentName: active.agentName, ask: asks ? { id: ask.id, site: ask.site } : null }
}

async function getTab(tabId: number): Promise<chrome.tabs.Tab | null> {
  return await chrome.tabs.get(tabId).catch(() => null)
}

/** Adds a tab to the agent's own group. Only tabs recorded here can be used by an agent. */
async function adopt(tabId: number, request: Call): Promise<void> {
  await updateSession((state) => ({
    tabs: { ...state.tabs, [tabId]: request.sessionId },
    current: { ...state.current, [request.sessionId]: tabId },
  }))
  const tab = await getTab(tabId)
  if (!tab) return
  const known = (await readSession()).groups[request.sessionId]
  const group = known === undefined ? null : await chrome.tabGroups.get(known).catch(() => null)
  const groupId = group && group.windowId === tab.windowId
    ? await chrome.tabs.group({ tabIds: [tabId], groupId: group.id })
    : await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: tab.windowId } })
  await chrome.tabGroups.update(groupId, { title: request.agentName, color: 'green' })
  await updateSession((state) => ({ groups: { ...state.groups, [request.sessionId]: groupId } }))
}

/** A new tab in the agents' own window, which never takes focus from the person. */
async function openTab(request: Call): Promise<number> {
  const { windowId } = await readSession()
  const existing = windowId === null ? null : await chrome.windows.get(windowId).catch(() => null)
  let tabId: number | undefined
  if (existing?.id !== undefined) {
    tabId = (await chrome.tabs.create({ windowId: existing.id, url: AGENT_TAB(), active: true })).id
  } else {
    const created = await chrome.windows.create({ url: AGENT_TAB(), focused: false, type: 'normal' })
    tabId = created?.tabs?.[0]?.id
    await updateSession(() => ({ windowId: created?.id ?? null }))
  }
  if (tabId === undefined) throw new ActionError('browser_failed', 'Chrome could not open a tab.')
  await adopt(tabId, request)
  return tabId
}

async function ownTab(request: Call, requested: number | undefined): Promise<chrome.tabs.Tab & { id: number }> {
  const state = await readSession()
  const tabId = requested ?? state.current[request.sessionId]
  // Checked on every call: an agent can never name one of the person's tabs, or another conversation's.
  const tab = tabId !== undefined && state.tabs[tabId] === request.sessionId ? await getTab(tabId) : null
  if (!tab || tab.id === undefined) throw new ActionError('no_tab', 'You have no such tab. Use tabs to list yours, or new_tab to open one.')
  return tab as chrome.tabs.Tab & { id: number }
}

async function loaded(tabId: number): Promise<chrome.tabs.Tab> {
  // Gives a navigation that was just asked for time to start.
  await sleep(300)
  const until = Date.now() + LOAD_MS
  for (;;) {
    const tab = await getTab(tabId)
    if (!tab) throw new ActionError('no_tab', 'The tab was closed.')
    if (tab.status === 'complete' || Date.now() >= until) return tab
    await sleep(200)
  }
}

/** Requires the person's permission for a site, asking when they have not decided. Throws unless it is allowed. */
async function requireSite(request: Call, tab: { id: number; url?: string }, url: string): Promise<void> {
  const refused = refusedPage(url)
  if (refused) throw new ActionError('page_refused', refused)
  const site = siteOf(url)!
  const denied = () => new ActionError('site_not_allowed', `The person did not allow ${site}. Do not retry or look for another way in. Tell them.`)
  const access = siteAccess(site, (await readLocal()).sites, (await readSession()).once[request.runId] ?? [])
  if (access === 'allow') return
  if (access === 'block') throw denied()

  const inPage = siteOf(tab.url ?? '') === site
  const ask: PendingAsk = { id: crypto.randomUUID(), site, agentName: request.agentName, tabId: tab.id, inPage }
  alive(request)
  // Another site is never asked about on top of a page, which could disguise the question.
  if (!inPage) await chrome.tabs.update(tab.id, { url: AGENT_TAB() })
  const decision = new Promise<SiteDecision | 'ended' | 'moved'>((resolve) => { answerAsk = { id: ask.id, resolve } })
  await show({ runId: request.runId, agentName: request.agentName, tabId: tab.id }, ask, request)
  try {
    const shown = await chrome.tabs.get(tab.id)
    // It may have moved before there was a question for `onUpdated` to end.
    if (inPage && siteOf(shown.url ?? '') !== site) movedAway(ask)
    await chrome.windows.update(shown.windowId, { drawAttention: true }).catch(() => undefined)
    const answer = await decision
    if (answer === 'moved') {
      throw new ActionError('page_changed', 'The page moved to another site before the person answered, so nothing was done. Take a new snapshot.')
    }
    if (answer === 'always') await updateSites((sites) => ({ ...sites, [site]: 'allow' }))
    if (answer === 'deny') await updateSites((sites) => ({ ...sites, [site]: 'block' }))
    if (answer === 'once') {
      await updateSession((state) => ({ once: { ...state.once, [request.runId]: [...(state.once[request.runId] ?? []), site] } }))
    }
    if (answer === 'deny' || answer === 'ended') {
      // Not `goBack`: Chrome skips pages nobody has clicked in. A new tab has nothing to return to and is closed instead.
      if (!inPage && siteOf(tab.url ?? '')) await chrome.tabs.update(tab.id, { url: tab.url }).catch(() => undefined)
      throw answer === 'deny' ? denied() : STOPPED()
    }
  } finally {
    if (answerAsk?.id === ask.id) answerAsk = null
    await updateSession((state) => state.ask?.id === ask.id ? { ask: null } : {})
  }
}

/** Runs an action in the tab's page, which must be on a site the person allowed. */
async function inPage(request: Call, tab: chrome.tabs.Tab & { id: number }, command: PageCommand): Promise<Record<string, unknown>> {
  const url = tab.url ?? ''
  await requireSite(request, tab, url)
  alive(request)
  await show({ runId: request.runId, agentName: request.agentName, tabId: tab.id }, null, request)
  alive(request)
  let outcome: PageResult | undefined
  try {
    const [injected] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: runPageAction, args: [new URL(url).origin, command] })
    outcome = injected?.result as PageResult | undefined
  } catch {
    throw new ActionError('page_unavailable', 'This page cannot be read, or it changed during the action. Take a new snapshot.')
  }
  if (!outcome) throw new ActionError('page_unavailable', 'The page changed during the action. Take a new snapshot.')
  if (!outcome.ok) throw new ActionError(outcome.code, outcome.message)
  return { tabId: tab.id, ...outcome.result }
}

/** Where a tab is. An address the person has not allowed is cut to its site, since the rest can hold private data. */
async function place(request: Call, tab: chrome.tabs.Tab): Promise<Record<string, unknown>> {
  const url = tab.url ?? ''
  const site = siteOf(url)
  if (!site) return { tabId: tab.id, url: '', title: '' }
  const allowed = !refusedPage(url) && siteAccess(site, (await readLocal()).sites, (await readSession()).once[request.runId] ?? []) === 'allow'
  return allowed ? { tabId: tab.id, url, title: tab.title ?? '' } : { tabId: tab.id, url: new URL(url).origin, title: '' }
}

async function goTo(request: Call, tab: chrome.tabs.Tab & { id: number }, url: string): Promise<Record<string, unknown>> {
  await requireSite(request, tab, url)
  alive(request)
  await chrome.tabs.update(tab.id, { url })
  const done = await loaded(tab.id)
  alive(request)
  await show({ runId: request.runId, agentName: request.agentName, tabId: tab.id }, null, request)
  return await place(request, done)
}

/**
 * Opens an address in a new agent tab. The only way an agent gets a tab: Chrome cannot say whether the person or a page
 * opened one, so the extension never takes over a tab it did not open itself.
 */
async function openAt(request: Call, url: string): Promise<Record<string, unknown>> {
  // Refused before a tab opens, so a refusal leaves nothing behind.
  const refused = refusedPage(url)
  if (refused) throw new ActionError('page_refused', refused)
  alive(request)
  const before = (await readSession()).current[request.sessionId]
  const tabId = await openTab(request)
  try {
    return await goTo(request, { ...(await chrome.tabs.get(tabId)), id: tabId }, url)
  } catch (error) {
    await chrome.tabs.remove(tabId).catch(() => undefined)
    // Back to the tab it was using, unless that one has gone too.
    if (before !== undefined) {
      await updateSession((state) => state.tabs[before] === request.sessionId ? { current: { ...state.current, [request.sessionId]: before } } : {})
    }
    throw error
  }
}

async function perform(request: Call): Promise<Record<string, unknown>> {
  const input: ChromeBrowserAction = request.input
  if (input.action === 'tabs') {
    const state = await readSession()
    const mine = await Promise.all(Object.entries(state.tabs).filter(([, owner]) => owner === request.sessionId).map(([id]) => getTab(Number(id))))
    return { tabs: await Promise.all(mine.filter((tab) => tab !== null).map(async (tab) => ({
      ...await place(request, tab), current: tab.id === state.current[request.sessionId],
    }))) }
  }
  if (input.action === 'new_tab') {
    return await openAt(request, input.url)
  }

  const tab = await ownTab(request, input.tabId)
  alive(request)
  if (input.action === 'close_tab') {
    await chrome.tabs.remove(tab.id)
    return {}
  }
  await updateSession((state) => ({ current: { ...state.current, [request.sessionId]: tab.id } }))
  switch (input.action) {
    case 'switch_tab':
      await chrome.tabs.update(tab.id, { active: true })
      await show({ runId: request.runId, agentName: request.agentName, tabId: tab.id }, null, request)
      return await place(request, tab)
    case 'navigate': return await goTo(request, tab, input.url)
    case 'back':
    case 'forward':
    case 'reload': {
      if (input.action === 'reload') await chrome.tabs.reload(tab.id)
      else {
        const move = async () => {
          alive(request)
          await (input.action === 'back' ? chrome.tabs.goBack(tab.id) : chrome.tabs.goForward(tab.id))
            .catch(() => { throw new ActionError('no_history', `There is no page to go ${input.action} to.`) })
        }
        await move()
        // Skip the page where the extension asked about a site. Chrome gives it no address here without the `tabs` permission.
        if (!(await loaded(tab.id)).url) await move()
      }
      return await place(request, await loaded(tab.id))
    }
    case 'wait_for': {
      const until = Date.now() + (input.ms ?? 10_000)
      for (;;) {
        const { found } = await inPage(request, await ownTab(request, tab.id), { action: 'has_text', text: input.text })
        if (found === true || Date.now() >= until) return { tabId: tab.id, found: found === true }
        await sleep(500)
      }
    }
    default: {
      const { tabId: _tabId, ...command } = input
      const { opens, ...result } = await inPage(request, tab, command)
      // A link that opens a new tab: the page heard the click, and the extension opens the tab.
      if (typeof opens === 'string') return { ...result, ...await openAt(request, opens) }
      if (input.action === 'snapshot' || input.action === 'read_text') return result
      // Report where the action led, which may be a site the person has not allowed yet.
      return { ...result, ...await place(request, await loaded(tab.id)) }
    }
  }
}

/** Runs one call. Stop, turning the browser off and the deadline all end it at once. */
export async function runBrowserCall(request: BrowserToolRequest, deadlineAt: number): Promise<LocalToolOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined
  clearTimeout(idleTimer)
  const call: Call = { ...request, ended: false, since: cleared }
  let halted = false
  try {
    if ((await readSession()).stopped.includes(request.runId)) throw STOPPED()
    const ended = new Promise<never>((_, reject) => {
      interrupt = reject
      timer = setTimeout(() => reject(new ActionError('timed_out',
        'The person did not answer, or the page took too long. Do not retry. Ask them to look at Chrome.')), Math.max(0, deadlineAt - Date.now() - 5_000))
    })
    await updateSession(() => cleared === call.since ? { active: { runId: request.runId, agentName: request.agentName, tabId: null } } : {})
    // Stopped or turned off before there was anything to interrupt.
    if (cleared !== call.since) throw STOPPED()
    return { ok: true, result: await Promise.race([perform(call), ended]) }
  } catch (error) {
    const known = error instanceof ActionError ? error : new ActionError('browser_failed', 'Chrome could not do that.')
    halted = known.code === 'stopped_by_user' || known.code === 'browser_off'
    return { ok: false, error: { code: known.code, message: known.message.slice(0, 2_000) } }
  } finally {
    call.ended = true
    clearTimeout(timer)
    interrupt = null
    // Nothing may stay answerable after its call has ended. This also lets a waiting call clean up its tab.
    answerAsk?.resolve('ended')
    answerAsk = null
    if (halted) await clearControl()
    else {
      await show((await readSession()).active, null, undefined, call.since)
      idleTimer = setTimeout(() => { void clearControl() }, IDLE_MS)
    }
  }
}

/** Removes every sign of control. Also run when the service worker starts, after Chrome may have stopped it mid-call. */
export async function clearControl(): Promise<void> {
  cleared++
  clearTimeout(idleTimer)
  await show(null, null)
}

/** Ends a question drawn on a page whose tab has left that site, so it can never be answered from another one. */
function movedAway(ask: PendingAsk): void {
  if (answerAsk?.id === ask.id) answerAsk.resolve('moved')
}

/** Answers the approval being shown; false when it is not the one on screen. */
export function answer(id: string, decision: SiteDecision): boolean {
  if (answerAsk?.id !== id) return false
  answerAsk.resolve(decision)
  return true
}

/** Stops the run that is using the browser, and refuses the rest of it. */
export async function stopActive(): Promise<void> {
  const { active } = await readSession()
  if (active) await updateSession((state) => ({ stopped: [...state.stopped.filter((id) => id !== active.runId), active.runId].slice(-200) }))
  interrupt?.(STOPPED())
  await clearControl()
}

/** The browser was turned off: end the call in progress and forget what agents were using. Their tabs stay open. */
export async function endAll(): Promise<void> {
  interrupt?.(new ActionError('browser_off', 'The person turned off "Let agents use this browser". Do not retry. Tell them.'))
  await clearControl()
  await updateSession(() => ({ tabs: {}, current: {}, groups: {}, windowId: null, once: {} }))
}

export function watchTabs(): void {
  chrome.tabs.onRemoved.addListener((tabId) => {
    void updateSession((state) => {
      const { [tabId]: _removed, ...tabs } = state.tabs
      return { tabs, current: Object.fromEntries(Object.entries(state.current).filter(([, id]) => id !== tabId)) }
    })
  })
  // A new page in the tab has none of the extension's UI yet.
  chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
    void readSession().then(async ({ active, ask }) => {
      if (ask?.inPage && ask.tabId === tabId && siteOf(tab.url ?? '') !== ask.site) movedAway(ask)
      if (change.status !== 'complete' || active?.tabId !== tabId) return
      await draw(tabId, await pageUi(active, ask, tabId))
      // As in `show`: Stop may have cleared this tab while it was being drawn on.
      if ((await readSession()).active?.tabId !== tabId) await draw(tabId, null)
    })
  })
}
