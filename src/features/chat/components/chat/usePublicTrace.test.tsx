import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createRequire } from 'node:module'
import React, { act, type ReactElement, useEffect } from 'react'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { usePublicTrace } from './usePublicTrace'

type Props = Parameters<typeof usePublicTrace>[0]
type TraceResult = ReturnType<typeof usePublicTrace>
type Instance = { props: Record<string, unknown>; children: Array<Instance | string> }
type Renderer = {
  root: { findAllByType(type: string): Instance[] }
  update(element: ReactElement): void
  unmount(): void
}
const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: ReactElement): Renderer
}

function text(node: Instance | string): string {
  return typeof node === 'string' ? node : node.children.map(text).join('')
}

const tool = (id: string) => ({ type: 'tool-invocation', toolInvocation: { toolCallId: id, toolName: 'x', state: 'output-available', toolInput: {}, toolOutput: {} } })
const omitted = { type: 'text', text: '[2 additional assistant parts omitted for storage]', storageOmittedParts: 2 }
const shortened = [omitted, tool('c'), { type: 'text', text: 'Answer.' }]

function page(parts: unknown[], earlier: number | null, resultSummary = '') {
  return new Response([
    JSON.stringify({ type: 'step', sequence: (earlier ?? -1) + 1, persistence: { content: '', parts } }),
    JSON.stringify({ type: 'done', legacy: false, earlier, resultSummary }),
    '',
  ].join('\n'), { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } })
}
const response = () => page([tool('a'), tool('b'), tool('c'), { type: 'text', text: 'Answer.' }], null)

async function mount(t: TestContext, props: Props) {
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
  let result!: TraceResult
  function Probe({ input }: { input: Props }) {
    const trace = usePublicTrace(input)
    useEffect(() => { result = trace }, [trace])
    return React.createElement('div', null, trace.workDetails, trace.replyDetails)
  }
  let renderer!: Renderer
  await act(async () => { renderer = create(React.createElement(Probe, { input: props })) })
  t.after(async () => {
    await act(async () => renderer.unmount())
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct)
    else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
  })
  return {
    get result() { return result },
    renderer,
    async update(next: Props) {
      await act(async () => renderer.update(React.createElement(Probe, { input: next })))
    },
  }
}

async function settle() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

const button = (mounted: { renderer: Renderer }, label: string) =>
  mounted.renderer.root.findAllByType('button').find(candidate => text(candidate) === label)
const calls = (result: TraceResult) => result.blocks.flatMap(block => block.kind === 'tool' ? [block.key] : [])

test('a reply saved in full opens without a request or a loading message', async t => {
  const request = t.mock.method(overlayAppClient, 'request', async () => response())
  const mounted = await mount(t, { messageId: 'message-1', enabled: true, parts: [tool('a'), { type: 'text', text: 'Answer.' }], blocks: [] })
  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  assert.equal(request.mock.callCount(), 0)
  assert.equal(mounted.result.workDetails, null)
})

test('a shortened reply loads every step when opened, earlier pages included', async t => {
  const urls: string[] = []
  const pages = [page([tool('b'), tool('c')], 7), page([tool('a')], null)]
  t.mock.method(overlayAppClient, 'request', async (url: string) => { urls.push(url); return pages.shift()! })
  const mounted = await mount(t, { messageId: 'message-1', enabled: true, parts: shortened, blocks: [] })
  await settle()
  assert.equal(urls.length, 0)
  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  await settle()
  await settle()
  assert.deepEqual(urls, ['/api/v1/conversations/trace?messageId=message-1', '/api/v1/conversations/trace?messageId=message-1&before=7'])
  assert.deepEqual(calls(mounted.result), ['a', 'b', 'c'])
  assert.equal(button(mounted, 'Show earlier steps'), undefined)
})

test('pages keep loading until the first step of the reply', async t => {
  const pages = [page([tool('d')], 9), page([tool('b'), tool('c')], 3), page([tool('a')], null)]
  const request = t.mock.method(overlayAppClient, 'request', async () => pages.shift()!)
  const mounted = await mount(t, { messageId: 'message-1', enabled: true, parts: [omitted, tool('c'), tool('d')], blocks: [] })
  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  await settle()
  await settle()
  assert.equal(request.mock.callCount(), 3)
  assert.deepEqual(calls(mounted.result), ['a', 'b', 'c', 'd'])
})

test('a shortened reply with no stored trace asks once and says its earliest steps were not kept', async t => {
  const request = t.mock.method(overlayAppClient, 'request', async () => new Response(null, { status: 404 }))
  const blocks: Props['blocks'] = [{ kind: 'text', text: 'Saved.' }]
  const mounted = await mount(t, { messageId: 'message-1', enabled: true, parts: shortened, blocks })
  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  await settle()
  assert.equal(request.mock.callCount(), 1)
  assert.equal(mounted.result.blocks, blocks)
  assert.match(text(mounted.renderer.root.findAllByType('p')[0]!), /earliest steps of this reply weren’t kept/)
})

test('completed traces stay cached across collapse and reopen', async t => {
  let requests = 0
  t.mock.method(overlayAppClient, 'request', async () => {
    requests++
    return response()
  })
  const mounted = await mount(t, { messageId: 'message-1', enabled: true, parts: shortened, blocks: [] })

  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  assert.equal(requests, 1)
  assert.equal(mounted.renderer.root.findAllByType('p').length, 0)

  await act(async () => mounted.result.onWorkExpandedChange(false))
  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  assert.equal(requests, 1)
})

test('same-message traces refetch after the enabled phase changes', async t => {
  let requests = 0
  t.mock.method(overlayAppClient, 'request', async () => {
    requests++
    return response()
  })
  const props = { messageId: 'message-1', enabled: true, parts: shortened, blocks: [] }
  const mounted = await mount(t, props)

  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  assert.equal(requests, 1)

  await mounted.update({ ...props, enabled: false })
  await mounted.update(props)
  await settle()
  assert.equal(requests, 2)
})

test('retry clears the error and shows loading until the new trace arrives', async t => {
  let requests = 0
  let resolveRetry!: (value: Response) => void
  t.mock.method(overlayAppClient, 'request', async () => {
    requests++
    if (requests === 1) throw new Error('Network unavailable.')
    return new Promise<Response>(resolve => { resolveRetry = resolve })
  })
  const mounted = await mount(t, { messageId: 'message-1', enabled: true, parts: shortened, blocks: [] })
  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  assert.match(mounted.renderer.root.findAllByType('p').map(text).join(' '), /Couldn’t load the earlier steps/)

  const retry = mounted.renderer.root.findAllByType('button').find(button => text(button) === 'Retry')
  assert.ok(retry)
  await act(async () => { (retry.props.onClick as () => void)() })
  assert.equal(requests, 2)
  assert.match(mounted.renderer.root.findAllByType('p').map(text).join(' '), /Loading earlier steps/)
  assert.doesNotMatch(mounted.renderer.root.findAllByType('p').map(text).join(' '), /Couldn’t load the earlier steps/)

  await act(async () => { resolveRetry(response()) })
  await settle()
  assert.equal(mounted.renderer.root.findAllByType('p').length, 0)
})

test('a cut answer with no work to open can still be shown in full', async t => {
  const request = t.mock.method(overlayAppClient, 'request', async () => page([{ type: 'text', text: 'The whole answer.' }], null))
  const cut = [{ type: 'text', text: '[earlier text omitted]\n\nanswer.' }]
  const mounted = await mount(t, { messageId: 'message-1', enabled: true, parts: cut, blocks: [{ kind: 'text', text: cut[0]!.text }] })
  assert.equal(request.mock.callCount(), 0)
  await act(async () => { (button(mounted, 'Show the full reply')!.props.onClick as () => void)() })
  await settle()
  assert.equal(request.mock.callCount(), 1)
  assert.deepEqual(mounted.result.blocks.map(block => block.kind === 'text' && block.text), ['The whole answer.'])
  assert.equal(button(mounted, 'Show the full reply'), undefined)
})

const checkpoint = { type: 'text', text: '[Earlier progress is available in the full trace]' }

test('a running checkpoint loads earlier steps only when opened and keeps live work', async t => {
  const request = t.mock.method(overlayAppClient, 'request', async () => page([tool('a'), tool('b')], null))
  const mounted = await mount(t, { messageId: 'm', enabled: false, live: true, parts: [checkpoint, tool('b'), tool('c')], blocks: [] })
  assert.equal(mounted.result.hasEarlierTrace, true)
  assert.equal(request.mock.callCount(), 0)
  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  assert.deepEqual(calls(mounted.result), ['a', 'b', 'c'])
  assert.equal(request.mock.callCount(), 1)
})

test('a non-overlapping checkpoint does not cause an endless fetch', async t => {
  const request = t.mock.method(overlayAppClient, 'request', async () => page([tool('a')], null))
  const mounted = await mount(t, { messageId: 'm', enabled: false, live: true, parts: [checkpoint, tool('d')], blocks: [] })
  await act(async () => mounted.result.onWorkExpandedChange(true))
  await settle()
  assert.equal(request.mock.callCount(), 1)
})

test('a legacy verification update after the answer stays behind the work disclosure', async t => {
  const answer = 'Added 20 records.'
  const updates = 'Checking for duplicates.'
  const request = t.mock.method(overlayAppClient, 'request', async (url: string) => {
    assert.equal(url, '/api/v1/conversations/trace?messageId=message-1&before=0')
    return page([], null, answer)
  })
  const mounted = await mount(t, {
    messageId: 'message-1', enabled: true,
    parts: [{ type: 'text', text: answer }, tool('a'), { type: 'text', text: updates }, tool('b'),
      { type: 'text', text: 'Checked against the request: no changes needed.' }],
    blocks: [{ kind: 'text', text: answer + '\n\nVerifying.' }, { kind: 'text', text: updates }],
  })
  await settle()
  assert.deepEqual(mounted.result.blocks, [{ kind: 'text', text: answer }])
  await act(async () => mounted.result.onWorkExpandedChange(true))
  assert.equal(mounted.result.blocks.length, 2)
  assert.equal(request.mock.callCount(), 1)
})
