import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ThreadPanelKind } from '@/shared/agents/agent-right-sidebar-preferences'
import { PRIVATE_THREAD_PANELS, THREAD_PANELS } from './ThreadPanel'
import { useThreadPanel } from './use-thread-panel'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

function ShownTab({ panels }: { panels: readonly ThreadPanelKind[] }) {
  return <>{useThreadPanel({ threadId: 'thread', threadOpen: true, panels }).shownTab?.kind}</>
}

function shownTab(t: test.TestContext, panels: readonly ThreadPanelKind[]) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const saved = JSON.stringify({ open: true, tabs: ['computer', 'assignments'], active: 'assignments' })
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { innerWidth: 1400, localStorage: { getItem: () => saved, setItem: () => {} } },
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  return renderToStaticMarkup(<ShownTab panels={panels} />)
}

test('the shown tab is the one on screen, so the computer connects when it replaces a hidden tab', (t) => {
  assert.equal(shownTab(t, THREAD_PANELS), 'assignments')
  assert.equal(shownTab(t, PRIVATE_THREAD_PANELS), 'computer')
})
