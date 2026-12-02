import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import React, { act, type ReactElement } from 'react'
import { UserMessageBubble } from './UserMessageBubble'

type Renderer = {
  root: { findAllByType(type: string): Array<{ props: Record<string, unknown> }> }
  update(element: ReactElement): void
  unmount(): void
}
const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: ReactElement, options: { createNodeMock(element: ReactElement): unknown }): Renderer
}

test('a message is measured when it changes size, not on every render', async (t) => {
  const size = { scrollHeight: 20 }
  let reads = 0
  const node = { get scrollHeight() { reads++; return size.scrollHeight } }
  const observed: unknown[] = []
  let resize = () => {}
  class Observer {
    constructor(callback: () => void) { resize = callback }
    observe(target: unknown) { observed.push(target) }
    disconnect() {}
  }
  const saved = { ResizeObserver: globalThis.ResizeObserver, window: globalThis.window }
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: Observer,
    window: Object.assign(Object.create(globalThis), { getComputedStyle: () => ({ lineHeight: '20px' }) }),
  })
  t.after(() => Object.assign(globalThis, saved))

  let renderer!: Renderer
  const bubble = (text: string) => <UserMessageBubble><p>{text}</p></UserMessageBubble>
  await act(async () => { renderer = create(bubble('short'), { createNodeMock: () => node }) })
  t.after(async () => { await act(async () => renderer.unmount()) })
  const expandButtons = () => renderer.root.findAllByType('button').length

  await act(async () => resize())
  assert.equal(expandButtons(), 0)
  const before = reads
  for (let render = 0; render < 100; render++) await act(async () => renderer.update(bubble('short')))
  assert.equal(reads, before)
  assert.equal(observed.length, 1)

  // Editing changes the size of the content, even while the box around it is clamped to ten lines.
  size.scrollHeight = 900
  await act(async () => resize())
  assert.equal(expandButtons(), 1)
  size.scrollHeight = 20
  await act(async () => { renderer.update(bubble('edited')); resize() })
  assert.equal(expandButtons(), 0)
})
