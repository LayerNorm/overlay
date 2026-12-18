import assert from 'node:assert/strict'
import test from 'node:test'
import { startAgentChat } from './agent-chat'

test('startAgentChat opens a new agent without queuing a user message', async (t) => {
  const values = new Map<string, string>()
  const previousWindow = globalThis.window
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      sessionStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => { values.delete(key) },
      },
      dispatchEvent: () => true,
    },
  })
  t.after(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: previousWindow })
  })
  let pendingAtNavigation: string | undefined

  const conversationId = await startAgentChat({
    workspaceId: 'workspace-1',
    agentId: 'agent-1',
    agentPrincipalId: 'agent-principal-1',
    surface: 'agents',
    resolveAgentThread: async () => ({ conversationId: 'conversation-new-agent', title: 'New thread' }),
    push: () => {
      pendingAtNavigation = values.get('overlay:pending-collaboration-message')
    },
  })

  assert.equal(conversationId, 'conversation-new-agent')
  assert.equal(pendingAtNavigation, undefined)
})
