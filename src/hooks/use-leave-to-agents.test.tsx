import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import React, { act, useEffect, useMemo, useState } from 'react'
import { useLeaveToAgents } from './use-leave-to-agents'

const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: React.ReactElement): { unmount(): void }
}
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })

const AGENTS = '/w/acme/workspace/agents?agent=a&id=t'
const canonical = (pathname: string) => pathname.replace(/^\/app\/w\/[^/]+\//, '/w/acme/workspace/')

/** Like WorkspaceScopedContentBoundary: rewrites the address it was mounted with, once the scope is known. */
function Page({ pathname, replace, scopeKnownAtOnce }: { pathname: string; replace(href: string): void; scopeKnownAtOnce: boolean }) {
  const [scopeKnown, setScopeKnown] = useState(scopeKnownAtOnce)
  useEffect(() => {
    if (!scopeKnown) { queueMicrotask(() => setScopeKnown(true)); return }
    if (canonical(pathname) !== pathname) replace(canonical(pathname))
  }, [pathname, replace, scopeKnown])
  return null
}

async function leaveFrom(start: string, scopeKnownAtOnce: boolean, target = AGENTS) {
  let location = start
  let pending: string | null = null
  const navigations: string[] = []
  const go = (href: string) => { pending = href; navigations.push(href) }
  let setPathname!: (value: string) => void
  let leave!: (href: string) => void
  let reveal!: () => void
  function Shell() {
    const [pathname, set] = useState(start)
    const [revealed, setRevealed] = useState(false)
    const router = useMemo(() => ({ push: go, replace: go }), [])
    const leaveToAgents = useLeaveToAgents(router, pathname, revealed)
    useEffect(() => { setPathname = set; leave = leaveToAgents; reveal = () => setRevealed(true) })
    return revealed ? <Page pathname={pathname} replace={router.replace} scopeKnownAtOnce={scopeKnownAtOnce} /> : null
  }
  let renderer!: ReturnType<typeof create>
  await act(async () => { renderer = create(<Shell />) })
  // Only the newest navigation lands: each one cancels those still pending, as Next's router does.
  const settle = async () => {
    for (let turn = 0; pending && turn < 10; turn++) {
      const next: string = pending
      pending = null
      location = next
      await act(async () => { setPathname(next.split('?')[0]!) })
    }
    assert.equal(pending, null, 'navigation never settled')
  }
  await act(async () => { leave(target); reveal() })
  await settle()
  return {
    location: () => location,
    navigations,
    async visit(href: string) { go(href); await settle() },
    async end() { await act(async () => { renderer.unmount() }) },
  }
}

for (const scopeKnownAtOnce of [true, false]) {
  test(`leaving setup opened over Work reaches Agents (page scope known ${scopeKnownAtOnce ? 'at once' : 'later'})`, async () => {
    const run = await leaveFrom('/app/w/workspace-1/work', scopeKnownAtOnce)
    assert.ok(run.navigations.includes('/w/acme/workspace/work'), 'the page must have tried to rewrite its old address')
    assert.equal(run.location(), AGENTS)
    // Once there, people can go anywhere, Work included.
    await run.visit('/w/acme/workspace/work')
    assert.equal(run.location(), '/w/acme/workspace/work')
    await run.end()
  })
}

test('leaving setup for Work reaches Work, then lets people go anywhere', async () => {
  const run = await leaveFrom('/app/w/workspace-1/agents', true, '/w/acme/workspace/work')
  assert.equal(run.location(), '/w/acme/workspace/work')
  await run.visit('/w/acme/workspace/files')
  assert.equal(run.location(), '/w/acme/workspace/files')
  await run.end()
})
