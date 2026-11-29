import { describe, expect, it } from 'vitest'
import { PAGE_TEXT_LIMIT } from '@overlay/chrome-bridge'
import { answerAppRequest, type BridgeHost } from '../src/sidepanel/bridge'

const tab = { id: 7, url: 'https://example.com/orders', title: 'Orders' }

function host(overrides: Partial<BridgeHost> = {}): BridgeHost {
  return {
    hasConsent: async () => true,
    requestConsent: async () => true,
    activeTab: async () => tab,
    readTab: async () => ({ url: tab.url, title: tab.title, selection: '  Late: #1042 ', text: 'All\n\n\n\norders' }),
    openTab: async () => undefined,
    browser: async () => ({ browser: { state: 'off' }, sites: { 'b.example': 'block', 'a.example': 'allow' } }),
    ...overrides,
  }
}

describe('answerAppRequest', () => {
  it('names the tab next to the panel', async () => {
    expect(await answerAppRequest({ type: 'page.current', id: '1' }, host())).toEqual({
      type: 'page.current',
      id: '1',
      page: { url: tab.url, title: tab.title },
      needsConsent: false,
    })
  })

  it('never looks at a tab without consent', async () => {
    const refused = host({
      hasConsent: async () => false,
      activeTab: async () => { throw new Error('must not look at the tab') },
      readTab: async () => { throw new Error('must not read the tab') },
    })
    expect(await answerAppRequest({ type: 'page.current', id: '1' }, refused))
      .toEqual({ type: 'page.current', id: '1', page: null, needsConsent: true })
    const context = await answerAppRequest({ type: 'page.context', id: '2' }, refused)
    expect(context).toMatchObject({ context: null })
    expect(JSON.stringify(context)).not.toContain(tab.url)
  })

  it('drops what it read when consent is taken back while reading', async () => {
    for (const type of ['page.current', 'page.context'] as const) {
      let consent = true
      const taken = host({
        hasConsent: async () => consent,
        activeTab: async () => { if (type === 'page.current') consent = false; return tab },
        readTab: async () => { consent = false; return { url: tab.url, title: tab.title, selection: '', text: 'Secret' } },
      })
      expect(JSON.stringify(await answerAppRequest({ type, id: '1' }, taken))).not.toMatch(/Secret|example\.com/)
    }
  })

  it('asks on its own screen, and taking consent back goes to the service worker', async () => {
    const asked = host({ hasConsent: async () => false, requestConsent: async () => true })
    expect(await answerAppRequest({ type: 'consent.status', id: '1' }, asked)).toEqual({ type: 'consent', id: '1', agreed: false })
    expect(await answerAppRequest({ type: 'consent.request', id: '2' }, asked)).toEqual({ type: 'consent', id: '2', agreed: true })
    const sent: unknown[] = []
    let consent = true
    const base = host()
    const revokes = host({
      hasConsent: async () => consent,
      browser: async (message) => { sent.push(message); consent = false; return base.browser(message) },
    })
    expect(await answerAppRequest({ type: 'consent.revoke', id: '3' }, revokes)).toEqual({ type: 'consent', id: '3', agreed: false })
    expect(sent).toEqual([{ type: 'consent.set', agreed: false }])
  })

  it("does not offer Chrome's own pages", async () => {
    const chromePage = host({ activeTab: async () => ({ id: 2, url: 'chrome://settings', title: 'Settings' }) })
    expect(await answerAppRequest({ type: 'page.current', id: '1' }, chromePage)).toMatchObject({ page: null })
    expect(await answerAppRequest({ type: 'page.context', id: '2' }, chromePage)).toMatchObject({
      context: null,
      error: 'Overlay can only read web pages.',
    })
  })

  it('reads the page text and selection, trimmed to the bridge limit', async () => {
    expect(await answerAppRequest({ type: 'page.context', id: '3' }, host())).toEqual({
      type: 'page.context',
      id: '3',
      context: { url: tab.url, title: tab.title, selection: 'Late: #1042', text: 'All\n\norders', truncated: false },
    })
    const long = host({ readTab: async () => ({ url: tab.url, title: '', selection: '', text: 'x'.repeat(PAGE_TEXT_LIMIT * 2) }) })
    const reply = await answerAppRequest({ type: 'page.context', id: '4' }, long)
    expect(reply).toMatchObject({ context: { truncated: true } })
  })

  it('opens a tab without reading the current one, and reports when it cannot', async () => {
    const opened: string[] = []
    const opens = host({
      activeTab: async () => { throw new Error('must not read the tab') },
      openTab: async (url) => { opened.push(url) },
    })
    const request = { type: 'tab.open', id: '6', url: 'https://checkout.stripe.com/c/pay' } as const
    expect(await answerAppRequest(request, opens)).toEqual({ type: 'tab.open', id: '6', opened: true })
    expect(opened).toEqual([request.url])
    const blocked = host({ openTab: async () => { throw new Error('No window') } })
    expect(await answerAppRequest(request, blocked)).toEqual({ type: 'tab.open', id: '6', opened: false })
  })

  it('reports a page it cannot script', async () => {
    const blocked = host({ readTab: async () => { throw new Error('Cannot access contents of the page') } })
    expect(await answerAppRequest({ type: 'page.context', id: '5' }, blocked)).toMatchObject({ context: null })
  })

  it('passes browser requests on without their id, and lists sites in order', async () => {
    const sent: unknown[] = []
    const base = host()
    const reply = await answerAppRequest({ type: 'browser.remove-site', id: '6', site: 'c.example' }, {
      ...base, browser: async (message) => { sent.push(message); return base.browser(message) },
    })
    expect(sent).toEqual([{ type: 'browser.remove-site', site: 'c.example' }])
    expect(reply).toEqual({ type: 'browser.status', id: '6', status: {
      browser: { state: 'off' }, sites: [{ site: 'a.example', access: 'allow' }, { site: 'b.example', access: 'block' }],
    } })
  })
})
