import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import React, { act, useState } from 'react'
import { ThreadSwitchBoundary, useBeginThreadSwitch, useSwitchDraft, useThreadSwitchReady } from './ThreadSwitchBoundary'

Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true })
const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: React.ReactElement): {
    update(element: React.ReactElement): void
    unmount(): void
    toJSON(): { props: { inert: boolean }; children: string[] } | unknown[]
  }
}

test('a location switch keeps the same source through a missing row and reveals the loaded destination once', () => {
  const previous = globalThis.window
  Object.assign(globalThis, { window: globalThis })
  let mounts = 0
  let begin!: ReturnType<typeof useBeginThreadSwitch>
  let finish!: ReturnType<typeof begin>
  function Thread({ id, ready }: { id: string; ready: boolean }) {
    begin = useBeginThreadSwitch()
    const [instance] = useState(() => ++mounts)
    const draft = useSwitchDraft()
    useThreadSwitchReady(ready)
    return <>{[id, instance, draft].join('/')}</>
  }
  function view(id: string, state: 'ready' | 'missing' | 'loading' = 'ready') {
    return <ThreadSwitchBoundary id={id} available={state !== 'missing'}>
      {state === 'missing' ? 'Could not open your agent' : <Thread id={id} ready={state === 'ready'} />}
    </ThreadSwitchBoundary>
  }
  let root!: ReturnType<typeof create>
  try {
    act(() => { root = create(view('local')) })
    act(() => { finish = begin('draft') })
    act(() => root.update(view('local', 'missing')))
    const source = root.toJSON()
    assert.match(JSON.stringify(source), /local\/1\//)
    act(() => finish('cloud'))
    act(() => root.update(view('cloud', 'missing')))
    assert.deepEqual(root.toJSON(), source)
    act(() => root.update(view('cloud', 'loading')))
    const pending = root.toJSON()
    assert.ok(Array.isArray(pending))
    assert.deepEqual(pending[0], source)
    assert.match(pending[1].props.className, /invisible/)
    act(() => root.update(view('cloud')))
    const done = root.toJSON()
    assert.ok(!Array.isArray(done))
    assert.deepEqual(done.children, ['cloud/2/draft'])
    assert.equal(done.props.inert, false)
    act(() => { finish = begin('failed') })
    act(() => finish())
    assert.deepEqual(root.toJSON(), done)
    act(() => { finish = begin('back') })
    act(() => finish('local'))
    act(() => root.update(view('local', 'loading')))
    act(() => root.update(view('local')))
    assert.match(JSON.stringify(root.toJSON()), /local\/3\/back/)
    act(() => { finish = begin('private') })
    act(() => root.update(view('other')))
    act(() => finish('local'))
    assert.match(JSON.stringify(root.toJSON()), /other\/4\//)
    assert.doesNotMatch(JSON.stringify(root.toJSON()), /private/)
  } finally {
    act(() => root?.unmount())
    Object.assign(globalThis, { window: previous })
  }
})
