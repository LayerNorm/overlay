import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ThreadPanelKind } from '@/shared/agents/agent-right-sidebar-preferences'
import { PRIVATE_THREAD_PANELS, THREAD_PANELS } from './ThreadPanel'
import { useThreadPanel } from './use-thread-panel'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

function ShownPage({ panels }: { panels: readonly ThreadPanelKind[] }) {
  return <>{useThreadPanel({ agentId: 'agent', threadId: 'thread', threadOpen: true, panels }).shownPage?.kind}</>
}

function shownPage(t: test.TestContext, panels: readonly ThreadPanelKind[]) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const saved = JSON.stringify({ open: true, page: 'files' })
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { innerWidth: 1400, localStorage: { getItem: () => saved, setItem: () => {} } },
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  return renderToStaticMarkup(<ShownPage panels={panels} />)
}

test('a private thread shows the settings when the remembered page needs a cloud thread', (t) => {
  assert.equal(shownPage(t, THREAD_PANELS), 'files')
  assert.equal(shownPage(t, PRIVATE_THREAD_PANELS), '')
})
