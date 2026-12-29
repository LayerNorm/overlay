import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConvexProvider, ConvexReactClient } from 'convex/react'
import type { DesktopBridge } from '@overlay/desktop-bridge'
import type { RoomChatActions } from './collaboration/AgentReplyActions'
import { useAgentThreadTurnActions } from './collaboration/useAgentThreadTurnActions'
import type { RoomMessageRecord } from './collaboration/room-message-view'
import { PrivateAgentMessage } from './private-threads/PrivateThreadRows'
import { usePrivateTurnActions } from './private-threads/usePrivateTurnActions'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

/**
 * Where a thread runs must not change what a person can do with a reply (internal/develop/private-threads.md). When
 * this fails, an action was added for one kind of thread only: add it to the other.
 */
const ACTIONS = ['onBranch', 'onDeleteTurn', 'onRegenerate', 'onReply']
const router = { push: () => undefined, replace: () => undefined } as never
const convex = new ConvexReactClient('https://fixture.convex.cloud')
const noop = () => undefined

function read<T>(useValue: () => T): T {
  const values: T[] = []
  function Probe({ onValue }: { onValue(value: T): void }) { onValue(useValue()); return null }
  renderToStaticMarkup(<ConvexProvider client={convex}><Probe onValue={(value) => { values.push(value) }} /></ConvexProvider>)
  return values[0]!
}

const offered = (actions: RoomChatActions) => Object.entries(actions).filter(([, item]) => typeof item === 'function').map(([key]) => key).sort()

function localActions(enabled: boolean, running = false) {
  return read(() => usePrivateTurnActions({
    bridge: {} as DesktopBridge, owner: { userId: 'u', workspaceId: 'w' } as never, threadId: 'private_1', enabled, running, canSend: true,
    remove: noop, refresh: async () => ({ messages: [] }) as never, resend: async () => undefined, onRemoved: noop, router,
  }))
}
const latest = { ids: ['r1'], latest: true, answers: true }

test('a reply offers the same actions in the cloud and on this computer', () => {
  const reply = { id: 'r1', turnId: 't1', authorKind: 'agent', content: 'Done', createdAt: 1, status: 'completed' } as RoomMessageRecord
  const cloud = read(() => useAgentThreadTurnActions({
    workspaceId: 'w', agentId: 'a', conversationId: 'c', mainMessages: [reply] as never, sendMessage: async () => ({ accepted: true }) as never, router,
  }))
  assert.deepEqual(offered(cloud!.actionsFor(reply, noop)), ACTIONS)
  assert.deepEqual(offered(localActions(true)(latest, noop)), ACTIONS)
  // A desktop app that can't change a turn still copies and quotes.
  assert.deepEqual(offered(localActions(false)(latest, noop)), ['onReply'])
})

test('only the latest answered reply can be retried, and nothing changes while a reply runs', () => {
  assert.equal(localActions(true)(latest, noop).retryDisabled, false)
  assert.equal(localActions(true)({ ...latest, latest: false }, noop).retryDisabled, true)
  assert.equal(localActions(true)({ ...latest, answers: false }, noop).retryDisabled, true)
  const running = localActions(true, true)(latest, noop)
  assert.equal(running.retryDisabled, true)
  assert.equal(running.actionsLocked, true)
})

test('a reply on this computer shows the action row of a cloud thread', () => {
  const html = renderToStaticMarkup(
    <PrivateAgentMessage message={{ id: 'r1', role: 'assistant', parts: [{ type: 'text', text: 'Done' }] }} agent={{ name: 'Atlas' } as never}
      actions={localActions(true)(latest, noop)} streaming={false} latest onApprove={noop as never} />)
  for (const label of ['Copy response', 'Regenerate response', 'Delete this turn from history', 'Reply', 'Branch chat from here']) {
    assert.match(html, new RegExp(`aria-label="${label}"`), label)
  }
})
