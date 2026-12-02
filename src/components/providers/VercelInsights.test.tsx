import React, { act } from 'react'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const navigation = vi.hoisted(() => ({ pathname: '/' }))
vi.mock('next/navigation', () => ({ usePathname: () => navigation.pathname }))

import { VercelInsights } from './VercelInsights'

const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: React.ReactElement): { update(element: React.ReactElement): void; unmount(): void }
}

const THREAD = 'private_0123456789abcdef01234567'
const AGENT = 'k57abc123def456ghi789jkl012mno34'
const ORIGIN = 'https://overlay.works'

type Script = { src: string; dataset: Record<string, string> }
type Call = [string, unknown]
type Clean = (event: { type: string; url: string; route?: string }) => { url: string } | null
type Browser = { vaq?: Call[]; siq?: Call[]; location: URL }

let scripts: Script[]
let browser: Browser

beforeEach(() => {
  scripts = []
  browser = { location: new URL(ORIGIN) }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', browser)
  vi.stubGlobal('document', {
    referrer: '',
    createElement: () => ({ src: '', dataset: {} }),
    head: {
      querySelector: (selector: string) => scripts.find((script) => selector.includes(script.src)) ?? null,
      appendChild: (script: Script) => scripts.push(script),
    },
  })
})
afterEach(() => vi.unstubAllGlobals())

/** Shows a page the way Next does: the address and the path change together. */
function open(root: ReturnType<typeof create> | null, address: string) {
  browser.location = new URL(address, ORIGIN)
  navigation.pathname = browser.location.pathname
  let next = root
  act(() => {
    if (next) next.update(<VercelInsights />)
    else next = create(<VercelInsights />)
  })
  return next!
}

/** What Vercel's scripts (0.1.3) send, given the calls the real components queued for them and their script tags. */
function sent() {
  const clean = (queue: Call[] | undefined) => queue?.findLast(([name]) => name === 'beforeSend')?.[1] as Clean
  // Every page view must come after `beforeSend` is set, and the script must not send its own.
  expect(browser.vaq?.[0]?.[0]).toBe('beforeSend')
  const analytics = scripts.find((script) => script.src.includes('/v1/script'))!
  expect(analytics.dataset.disableAutoTrack).toBe('1')
  const view = browser.vaq!.filter(([name]) => name === 'pageview').at(-1)![1] as { route: string }
  const speed = scripts.find((script) => script.src.includes('speed-insights'))!
  return {
    view: { o: clean(browser.vaq)({ type: 'pageview', url: browser.location.href })?.url, dp: view.route },
    vital: {
      href: clean(browser.siq)({ type: 'vital', url: browser.location.href, route: speed.dataset.route })?.url,
      route: speed.dataset.route,
    },
  }
}

test('first load and in-app navigation send the page without any ID', () => {
  const cleanPage = { o: `${ORIGIN}/app/w/:workspace/agents`, dp: '/app/w/:workspace/agents' }
  const root = open(null, `/app/w/acme/agents?scope=personal&agent=${AGENT}&id=${THREAD}#${THREAD}`)
  expect(sent()).toEqual({ view: cleanPage, vital: { href: cleanPage.o, route: cleanPage.dp } })

  const views = () => browser.vaq!.filter(([name]) => name === 'pageview').length
  const before = views()
  open(root, `/app/agents/${AGENT}?id=${THREAD}`)
  expect(views()).toBe(before + 1)
  expect(sent()).toEqual({
    view: { o: `${ORIGIN}/app/agents/:id`, dp: '/app/agents/:id' },
    vital: { href: `${ORIGIN}/app/agents/:id`, route: '/app/agents/:id' },
  })

  open(root, `/app/w/acme/agents?id=${THREAD}`)
  expect(JSON.stringify(sent())).not.toMatch(/private_|acme|k57abc/)
  act(() => root.unmount())
})

test('a marketing page view still counts, with its campaign', () => {
  const root = open(null, '/pricing?utm_source=news&ref=x')
  expect(sent().view).toEqual({ o: `${ORIGIN}/pricing?utm_source=news`, dp: '/pricing' })
  act(() => root.unmount())
})
