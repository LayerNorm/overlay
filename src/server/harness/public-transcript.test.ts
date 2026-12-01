import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { afterEach, expect, test, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { createPublicTranscriptStream, readPublicTranscriptStep } from './public-transcript'
import { compactTranscriptSnapshot } from './transcript-snapshot'

afterEach(() => vi.unstubAllGlobals())

test('full stored payload survives gzip and digest verification, including long and deeply nested values', async () => {
  const input = { content: 'An update.', parts: [{ type: 'tool-invocation', toolInvocation: {
    toolCallId: 'call', toolName: 'read_file', toolOutput: { body: 'complete '.repeat(4_000) },
  } }] }
  const json = JSON.stringify(input)
  const fetch = vi.fn().mockResolvedValue(new Response(Uint8Array.from(gzipSync(json)).buffer))
  vi.stubGlobal('fetch', fetch)
  const step = { sequence: 0, persistence: { content: '', parts: [] }, fullPersistenceUrl: 'https://storage.test/full',
    fullPersistenceDigest: createHash('sha256').update(json).digest('hex') }
  expect(await readPublicTranscriptStep(step, new AbortController().signal)).toEqual({ persistence: input, legacy: false })
  fetch.mockResolvedValueOnce(new Response(Uint8Array.from(gzipSync(json)).buffer))
  await expect(readPublicTranscriptStep({ ...step, fullPersistenceDigest: 'a'.repeat(64) }, new AbortController().signal))
    .rejects.toThrow('integrity')
  await expect(readPublicTranscriptStep({ ...step, fullPersistenceUrl: null }, new AbortController().signal))
    .rejects.toThrow('unavailable')
})

test('streams one page in order, says where the page above it starts and rejects a wrong cursor', async () => {
  const step = (sequence: number) => ({ sequence, persistence: { content: `Step ${sequence}`, parts: [
    { type: 'text', text: 'word '.repeat(2_000) },
    { type: 'tool-invocation', toolInvocation: { toolCallId: `call-${sequence}`, toolName: 'computer_write_file', state: 'output-available',
      toolInput: { path: 'a/report.md', contents: 'line\n'.repeat(4_000) }, toolOutput: { success: true, created: true } } },
  ] } })
  const read = async (page: Parameters<typeof createPublicTranscriptStream>[0]['page']) => {
    const stream = createPublicTranscriptStream({ page, signal: new AbortController().signal })
    return (await new Response(stream).text()).trim().split('\n').map(line => JSON.parse(line))
  }
  const steps = Array.from({ length: 10 }, (_, index) => step(index + 5))
  const records = await read({ steps, nextSequence: 5, resultSummary: 'Finished.' })
  expect(records.filter(record => record.type === 'step').map(record => record.sequence)).toEqual(steps.map(item => item.sequence))
  expect(records.at(-1)).toEqual({ type: 'done', legacy: true, earlier: 5, resultSummary: 'Finished.' })
  // Text is whole. A long tool value is short, with the details its row shows.
  const [text, tool] = records[0].persistence.parts
  expect(text.text).toBe('word '.repeat(2_000))
  expect(tool.toolInvocation.toolInput.path).toBe('a/report.md')
  expect(tool.toolInvocation.toolOutput).toMatchObject({ created: true, linesAdded: 4_000, linesRemoved: 0 })
  expect(JSON.stringify(tool).length).toBeLessThan(6_000)
  expect((await read({ steps, nextSequence: 14 })).at(-1).type).toBe('error')
  expect((await read({ steps: [...steps].reverse(), nextSequence: null })).at(-1).type).toBe('error')
})

test('delivery snapshot fits the byte limit even with large Unicode values and retains its last answer', () => {
  const input = { content: '界'.repeat(170_000), parts: [
    ...Array.from({ length: 100 }, (_, index) => ({ type: 'tool-invocation', toolInvocation: {
      toolCallId: `call-${index}`, toolName: 'read_file', toolOutput: { value: '界'.repeat(8_000) },
    } })), { type: 'text', text: 'The final answer.' },
  ] }
  const snapshot = compactTranscriptSnapshot(input)
  expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThan(256 * 1024)
  expect(snapshot.content.length).toBeLessThanOrEqual(160_000)
  expect(snapshot.parts.length).toBeLessThanOrEqual(81)
  expect(snapshot.parts.at(-1)).toEqual({ type: 'text', text: 'The final answer.' })
  expect(input.parts).toHaveLength(101)
})
