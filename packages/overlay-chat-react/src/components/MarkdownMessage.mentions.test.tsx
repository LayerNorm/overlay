import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { createRequire } from 'node:module'
import { MarkdownMessage, type ChatMessageMention } from './MarkdownMessage'

const { create } = createRequire(import.meta.url)('react-test-renderer') as {
  create(element: React.ReactElement, options?: unknown): { update(element: React.ReactElement): void; unmount(): void; toJSON(): unknown }
}

test('a mention looked up after the message is drawn still becomes a chip', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const chips = (tree: unknown) => (JSON.stringify(tree).match(/"data-mention"/g) ?? []).length
  const message = (mentions: ChatMessageMention[]) => <MarkdownMessage text="Use @Gmail for this" isStreaming={false} mentions={mentions} />
  let view!: ReturnType<typeof create>
  await act(async () => { view = create(message([])) })
  assert.equal(chips(view.toJSON()), 0)
  await act(async () => { view.update(message([{ type: 'skill', id: 'gmail', name: 'Gmail' }])) })
  assert.equal(chips(view.toJSON()), 1)
  await act(async () => view.unmount())
})
