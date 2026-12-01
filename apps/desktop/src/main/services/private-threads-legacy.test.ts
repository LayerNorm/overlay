import { methodSchemas, type Results } from '@overlay/desktop-bridge'
import { describe, expect, it } from 'vitest'
import { legacyInput, wholeList, wholeThread } from './private-threads-legacy'

const thread = { id: 't' } as Results['localThreads.get']['thread']
const message = (id: string) => ({ id, role: 'user' as const, parts: [] })

describe('calls from a page older than localThreadPages', () => {
  it('still reads the whole thread and the newest 500 threads', async () => {
    const pages: Record<string, Results['localThreads.get']> = {
      latest: { thread, running: true, messages: [message('m5')], older: 'm5', newer: null },
      m5: { thread, running: true, messages: [message('m3'), message('m4')], older: 'm3', newer: 'm4' },
      m3: { thread, running: true, messages: [message('m1'), message('m2')], older: null, newer: 'm2' }
    }
    const whole = await wholeThread(async (page) => pages[page?.before ?? 'latest']!)
    expect(whole).toEqual({ thread, running: true, messages: ['m1', 'm2', 'm3', 'm4', 'm5'].map(message) })

    const list = await wholeList(async (after) => ({
      threads: Array.from({ length: 100 }, () => thread), running: [], next: String(Number(after ?? 0) + 1)
    }))
    expect(list).toEqual({ threads: Array.from({ length: 500 }, () => thread), running: [] })
  })

  it('uses only what the transcript adds, as the paged contract accepts it', () => {
    const old = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'changed history' }] }]
    const said = legacyInput([...old, { id: 'm2', role: 'user', parts: [{ type: 'text', text: 'hi' }] }])
    const answered = legacyInput([...old, {
      id: 'm2', role: 'assistant', parts: [
        { type: 'tool-computer_exec', state: 'output-available', input: {}, approval: { id: 'before', approved: true } },
        { type: 'tool-computer_exec', state: 'approval-responded', input: { command: 'changed' }, approval: { id: 'now', approved: false } }
      ]
    }])
    expect(said).toEqual({ message: { id: 'm2', text: 'hi' } })
    expect(answered).toEqual({ approvals: [{ id: 'now', approved: false }] })
    const turn = {
      owner: { userId: 'u', workspaceId: 'w' }, threadId: 't', turnId: 't', approvalMode: 'ask' as const,
      model: { provider: 'anthropic' as const, modelId: 'm' }, agent: { name: 'A' }
    }
    for (const input of [said, answered]) expect(methodSchemas['localThreads.send'].safeParse({ ...turn, input }).success).toBe(true)
  })
})
