import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createRequire } from 'node:module'
import React, { act, useRef, type ReactElement } from 'react'
import { useFocusComposerOnOpen, useSlashFocusesComposer } from './useComposerFocus'

type Renderer = { update(element: ReactElement): void; unmount(): void }
const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: ReactElement): Renderer
}

type FakeElement = {
  tag: string
  parent: FakeElement | null
  isConnected: boolean
  isContentEditable: boolean
  visible: boolean
  closest(selector: string): FakeElement | null
  contains(other: FakeElement): boolean
  getClientRects(): unknown[]
}

function element(tag: string, parent: FakeElement | null = null, editable = false): FakeElement {
  const el: FakeElement = {
    tag,
    parent,
    isConnected: true,
    isContentEditable: editable,
    visible: true,
    closest(selector) {
      const textField = /input|textarea|contenteditable/.test(selector)
      for (let node: FakeElement | null = el; node; node = node.parent) {
        if (textField && (node.tag === 'input' || node.isContentEditable)) return node
      }
      return null
    },
    contains(other) {
      for (let node: FakeElement | null = other; node; node = node.parent) if (node === el) return true
      return false
    },
    getClientRects: () => (el.visible ? [{}] : []),
  }
  return el
}

function dom(t: TestContext, { coarse = false } = {}) {
  const body = element('body')
  const state = { active: body as FakeElement, modalOpen: false, composerMounted: true }
  const composerEl = element('div', body, true)
  const listeners = new Set<(event: KeyboardEvent) => void>()
  const frames: Array<() => void> = []
  const focusCalls: string[] = []
  const previous = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    Element: Object.getOwnPropertyDescriptor(globalThis, 'Element'),
    act: Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT'),
  }
  class ElementStub {
    static [Symbol.hasInstance](value: unknown) {
      return Boolean(value && typeof value === 'object' && 'closest' in value)
    }
  }
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
  Object.defineProperty(globalThis, 'Element', { configurable: true, value: ElementStub })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      body,
      get activeElement() { return state.active },
      querySelector: () => (state.modalOpen ? {} : null),
    },
  })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      addEventListener: (_type: string, listener: (event: KeyboardEvent) => void) => { listeners.add(listener) },
      removeEventListener: (_type: string, listener: (event: KeyboardEvent) => void) => { listeners.delete(listener) },
      requestAnimationFrame: (callback: () => void) => frames.push(callback),
      cancelAnimationFrame: (handle: number) => { frames[handle - 1] = () => {} },
      matchMedia: () => ({ matches: coarse }),
    },
  })
  t.after(() => {
    for (const [key, descriptor] of Object.entries({
      window: previous.window,
      document: previous.document,
      Element: previous.Element,
      IS_REACT_ACT_ENVIRONMENT: previous.act,
    })) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  const composer = {
    focus: () => { focusCalls.push('focus'); state.active = composerEl },
    getElement: () => (state.composerMounted ? (composerEl as unknown as HTMLElement) : null),
  }
  const press = (key: string, target: FakeElement, modifiers: Partial<KeyboardEvent> = {}) => {
    let prevented = false
    const event = {
      key, target, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false,
      get defaultPrevented() { return prevented },
      preventDefault: () => { prevented = true },
      ...modifiers,
    } as unknown as KeyboardEvent
    for (const listener of listeners) listener(event)
    return prevented
  }
  const runFrames = (count = 100) => {
    for (let i = 0; i < count && frames.length; i += 1) {
      const pending = frames.splice(0)
      for (const callback of pending) callback()
    }
  }
  return { body, composer, composerEl, focusCalls, press, runFrames, state }
}

function Slash({ composer }: { composer: ReturnType<typeof dom>['composer'] }) {
  const ref = useRef(composer)
  useSlashFocusesComposer(ref)
  return null
}

function OnOpen({ composer, threadKey }: { composer: ReturnType<typeof dom>['composer']; threadKey: string | null }) {
  const ref = useRef(composer)
  useFocusComposerOnOpen(ref, threadKey)
  return null
}

test('slash focuses the composer from the thread but not from another text field', (t) => {
  const env = dom(t)
  let renderer: Renderer | undefined
  act(() => { renderer = create(<Slash composer={env.composer} />) })

  assert.equal(env.press('/', env.body), true)
  assert.deepEqual(env.focusCalls, ['focus'])

  const search = element('input', env.body)
  assert.equal(env.press('/', search), false)
  assert.equal(env.press('/', env.composerEl), false)
  assert.equal(env.press('/', env.body, { metaKey: true }), false)
  assert.equal(env.press('?', env.body), false)

  env.composerEl.visible = false
  assert.equal(env.press('/', env.body), false)
  assert.deepEqual(env.focusCalls, ['focus'])
  act(() => renderer?.unmount())
})

test('opening a thread focuses the composer once it mounts, and again for the next thread', (t) => {
  const env = dom(t)
  env.state.composerMounted = false
  let renderer: Renderer | undefined
  act(() => { renderer = create(<OnOpen composer={env.composer} threadKey="a" />) })
  env.runFrames(3)
  assert.deepEqual(env.focusCalls, [])

  env.state.composerMounted = true
  env.runFrames()
  assert.deepEqual(env.focusCalls, ['focus'])

  env.state.active = env.body
  act(() => renderer?.update(<OnOpen composer={env.composer} threadKey="b" />))
  env.runFrames()
  assert.deepEqual(env.focusCalls, ['focus', 'focus'])
  act(() => renderer?.unmount())
})

test('opening a thread leaves focus alone in another field, under a dialog, or on touch screens', (t) => {
  const env = dom(t)
  env.state.active = element('input', env.body)
  let renderer: Renderer | undefined
  act(() => { renderer = create(<OnOpen composer={env.composer} threadKey="a" />) })
  env.runFrames()

  env.state.active = env.body
  env.state.modalOpen = true
  act(() => renderer?.update(<OnOpen composer={env.composer} threadKey="b" />))
  env.runFrames()
  assert.deepEqual(env.focusCalls, [])
  act(() => renderer?.unmount())
})

test('touch screens never autofocus the composer', (t) => {
  const env = dom(t, { coarse: true })
  let renderer: Renderer | undefined
  act(() => { renderer = create(<OnOpen composer={env.composer} threadKey="a" />) })
  env.runFrames()
  assert.deepEqual(env.focusCalls, [])
  act(() => renderer?.unmount())
})
