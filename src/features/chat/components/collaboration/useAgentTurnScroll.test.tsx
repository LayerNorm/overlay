import assert from 'node:assert/strict'
import test from 'node:test'
import React, { useEffect, type RefObject } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { agentTurnSpacerHeight, useAgentTurnScroll } from './useAgentTurnScroll'
import type { RoomMessageRecord } from './room-message-view'

Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true })

test('new agent exchanges anchor at the top without discarding history or dragging the reader during streaming', async () => {
  const originals = Object.fromEntries(['document', 'ResizeObserver'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const spacer = { style: { height: '0px' }, get offsetHeight() { return Number.parseFloat(this.style.height) }, parentElement: {} }
  let contentHeight = 1200
  let targetTop = 1000
  const list = {
    scrollTop: 0,
    clientHeight: 600,
    get scrollHeight() { return contentHeight + spacer.offsetHeight },
    getBoundingClientRect: () => ({ top: 0 }),
    addEventListener() {},
    removeEventListener() {},
  }
  const target = { getBoundingClientRect: () => ({ top: targetTop - list.scrollTop }) }
  Object.defineProperties(globalThis, {
    document: { configurable: true, value: { getElementById: () => target } },
    ResizeObserver: { configurable: true, value: class { observe() {} disconnect() {} } },
  })
  let scroll!: ReturnType<typeof useAgentTurnScroll>
  function Harness({ messages, conversationId = 'room' }: { messages: RoomMessageRecord[]; conversationId?: string }) {
    const currentScroll = useAgentTurnScroll({ enabled: true, conversationId, messages, listRef: { current: list } as unknown as RefObject<HTMLDivElement> })
    const { spacerRef } = currentScroll
    useEffect(() => {
      scroll = currentScroll
    }, [currentScroll])
    return <div ref={spacerRef} />
  }
  const history: RoomMessageRecord[] = [
    { id: 'old-user', turnId: 'old', authorKind: 'human', content: 'Previous question', createdAt: 1 },
    { id: 'old-agent', turnId: 'old-reply', authorKind: 'agent', content: 'Previous answer', createdAt: 2 },
  ]
  const pending: RoomMessageRecord = { id: 'optimistic_new', turnId: 'new', clientNonce: 'nonce', authorKind: 'human', content: 'Next question', delivery: 'sending', createdAt: 3 }
  let renderer!: ReactTestRenderer
  try {
    await act(async () => { renderer = create(<Harness messages={history} />, { createNodeMock: () => spacer }) })
    assert.equal(list.scrollTop, 0)
    const messages = [...history, pending]
    const snapshot = structuredClone(messages)
    await act(async () => { renderer.update(<Harness messages={messages} />) })
    assert.equal(list.scrollTop, 996, 'only a 4px gap stays above the turn, so a day divider is hidden')
    assert.equal(spacer.style.height, '396px')
    assert.deepEqual(messages, snapshot)
    list.scrollTop = 400
    contentHeight = 1500
    await act(async () => { renderer.update(<Harness messages={[...history, { ...pending, id: 'saved', delivery: undefined }]} />) })
    assert.equal(list.scrollTop, 400, 'streaming must not pull the reader away from history')
    assert.equal(spacer.style.height, '96px')
    targetTop = 1600
    contentHeight = 1800
    await act(async () => { renderer.update(<Harness messages={[...messages, { ...pending, id: 'next', turnId: 'next', clientNonce: 'next-nonce' }]} />) })
    assert.equal(list.scrollTop, 1596)
    Object.assign(list, { ownerDocument: { defaultView: { getComputedStyle: () => ({ scrollPaddingTop: '60px' }) } } })
    await act(async () => { renderer.update(<Harness messages={[...messages, { ...pending, id: 'floating', turnId: 'floating', clientNonce: 'floating-nonce' }]} />) })
    assert.equal(list.scrollTop, 1536, 'the turn lands below a floating header, not under it')
    scroll.release()
    assert.equal(spacer.style.height, '0px')
    assert.equal(scroll.anchored.current, false)
    await act(async () => { renderer.update(<Harness conversationId="other-room" messages={history} />) })
    assert.equal(scroll.anchored.current, false)
  } finally {
    if (renderer) await act(async () => { renderer.unmount() })
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('a short thread keeps its first message in place when the reply row shrinks, until the reader scrolls', async () => {
  const originals = Object.fromEntries(['document', 'ResizeObserver'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const spacer = { style: { height: '0px' }, get offsetHeight() { return Number.parseFloat(this.style.height) }, parentElement: {} }
  // A 30px day divider above the turn, bottom-aligned in a 600px viewport until the spacer fills it.
  let turnHeight = 165
  let scrollTop = 0
  let onResize = () => {}
  const listeners = new Map<string, () => void>()
  const list = {
    clientHeight: 600,
    get scrollHeight() { return Math.max(600, 30 + turnHeight + spacer.offsetHeight) },
    // Like a browser, never scroll past the end, even when the content shrinks.
    get scrollTop() { return scrollTop = Math.min(scrollTop, this.scrollHeight - this.clientHeight) },
    set scrollTop(value: number) { scrollTop = Math.min(value, this.scrollHeight - this.clientHeight) },
    getBoundingClientRect: () => ({ top: 0 }),
    addEventListener(event: string, listener: () => void) { listeners.set(event, listener) },
    removeEventListener(event: string) { listeners.delete(event) },
  }
  const target = { getBoundingClientRect: () => ({ top: list.scrollHeight - spacer.offsetHeight - turnHeight - list.scrollTop }) }
  Object.defineProperties(globalThis, {
    document: { configurable: true, value: { getElementById: () => target } },
    ResizeObserver: { configurable: true, value: class { constructor(callback: () => void) { onResize = callback } observe() {} disconnect() {} } },
  })
  function Harness({ messages }: { messages: RoomMessageRecord[] }) {
    const { spacerRef } = useAgentTurnScroll({ enabled: true, conversationId: 'room', messages, listRef: { current: list } as unknown as RefObject<HTMLDivElement> })
    return <div ref={spacerRef} />
  }
  let renderer!: ReactTestRenderer
  try {
    await act(async () => { renderer = create(<Harness messages={[]} />, { createNodeMock: () => spacer }) })
    await act(async () => { renderer.update(<Harness messages={[{ id: 'optimistic_first', turnId: 'first', clientNonce: 'nonce', authorKind: 'human', content: 'Hi', delivery: 'sending', createdAt: 1 }]} />) })
    assert.equal(list.scrollTop, 26, 'the divider is hidden above the first message')
    turnHeight = 100
    onResize()
    assert.equal(list.scrollTop, 26, 'a shrinking reply row does not bring the divider back')
    listeners.get('wheel')!()
    list.scrollTop = 0
    turnHeight = 60
    onResize()
    assert.equal(list.scrollTop, 0, 'the reader is never pulled back after scrolling')
  } finally {
    if (renderer) await act(async () => { renderer.unmount() })
    for (const [key, descriptor] of Object.entries(originals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

test('turn space disappears once the response fills the viewport', () => {
  assert.equal(agentTurnSpacerHeight(600, 200), 400)
  assert.equal(agentTurnSpacerHeight(600, 900), 0)
})
