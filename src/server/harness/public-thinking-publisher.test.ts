import { expect, test, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const { PublicThinkingPublisher, trimLiveThinking } = await import('./public-thinking-publisher')

test('long thinking keeps its newest part, cut at a word', () => {
  const trimmed = trimLiveThinking(`${'old words '.repeat(700)}newest`)
  expect(trimmed.length).toBeLessThanOrEqual(3_001)
  expect(trimmed).toMatch(/^…(old|words) .* newest$/)
  expect(trimLiveThinking('short')).toBe('short')
})

test('thinking is written at once, then in batches that each replace the last', async () => {
  vi.useFakeTimers()
  const writes: string[] = []
  const publisher = new PublicThinkingPublisher(async text => { writes.push(text) })
  publisher.push('One')
  await vi.advanceTimersByTimeAsync(0)
  publisher.push(' two')
  publisher.push(' three')
  expect(writes).toEqual(['One'])
  await vi.advanceTimersByTimeAsync(300)
  expect(writes).toEqual(['One', 'One two three'])
  publisher.push(' four')
  await publisher.finish()
  publisher.push(' ignored')
  await publisher.finish()
  expect(writes).toEqual(['One', 'One two three', 'One two three four'])
  vi.useRealTimers()
})

test('text that arrives during the last write is still written', async () => {
  const writes: string[] = []
  let release = () => {}
  const publisher = new PublicThinkingPublisher(text => new Promise<void>(resolve => { writes.push(text); release = resolve }))
  publisher.push('One')
  publisher.push(' two')
  const finished = publisher.finish()
  release()
  await vi.waitFor(() => expect(writes).toHaveLength(2))
  release()
  await finished
  expect(writes).toEqual(['One', 'One two'])
})
