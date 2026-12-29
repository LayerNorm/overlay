import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { UIMessage } from 'ai'
import { ContinueBar } from './SyncedThreadCopy'
import { remoteAvailability, remotePhase, withRemoteTurn } from './useRemoteThread'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const NOW = 1_000_000_000
const computer = { known: true, removed: false, off: false, remoteSeenAt: NOW - 1_000 }
const command = { id: 'c', status: 'claimed' as const, input: null, error: null, createdAt: NOW, deadlineAt: NOW + 30_000, seenAt: NOW, bodies: [] }

test('a computer can be continued on only while Overlay is open there and it is on', () => {
  assert.equal(remoteAvailability(undefined, NOW), 'unknown')
  assert.equal(remoteAvailability(computer, NOW), 'online')
  assert.equal(remoteAvailability({ ...computer, remoteSeenAt: NOW - 200_000 }, NOW), 'offline')
  assert.equal(remoteAvailability({ ...computer, off: true }, NOW), 'off')
  assert.equal(remoteAvailability({ ...computer, removed: true, off: true }, NOW), 'removed')
  assert.equal(remoteAvailability({ ...computer, known: false, removed: true }, NOW), 'offline')
})

test('a turn nobody picked up is missed, and one that stops reporting is lost', () => {
  assert.equal(remotePhase(null, NOW), 'idle')
  assert.equal(remotePhase({ ...command, status: 'pending' }, NOW), 'running')
  assert.equal(remotePhase({ ...command, status: 'pending' }, NOW + 31_000), 'missed')
  assert.equal(remotePhase(command, NOW + 60_000), 'running')
  assert.equal(remotePhase(command, NOW + 200_000), 'lost')
})

test('the turn in progress follows the synced messages without showing anything twice', () => {
  const saved = [{ id: 'a', role: 'user', parts: [] }, { id: 'b', role: 'assistant', parts: [] }] as UIMessage[]
  const body = (id: string) => JSON.stringify({ id, role: 'assistant', parts: [{ type: 'text', text: 'new' }] })
  assert.deepEqual(withRemoteTurn(saved, { id: 'c', text: 'Hi' }, [body('d')]).map(({ id }) => id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(withRemoteTurn(saved, { id: 'a', text: 'Hi' }, [body('b')]).map(({ id, parts }) => `${id}${parts.length}`), ['a0', 'b1'])
})

test('the bar offers the computer only when it can be used', () => {
  const bar = (availability: Parameters<typeof ContinueBar>[0]['availability']) => renderToStaticMarkup(
    <ContinueBar computer="Studio" availability={availability} starting={false} onCloud={() => undefined} onComputer={() => undefined} />)
  assert.match(bar('online'), /Continue on your computer/)
  for (const other of ['offline', 'off', 'removed', 'unknown'] as const) assert.doesNotMatch(bar(other), /Continue on your computer/)
  assert.match(bar('off'), /Open Settings/)
  assert.match(renderToStaticMarkup(<ContinueBar computer="Your computer" availability="online" starting={false} onCloud={() => undefined} onComputer={() => undefined} />), /runs on your computer/)
  for (const any of ['online', 'offline', 'off', 'removed', 'unknown'] as const) assert.match(bar(any), /Continue in the cloud/)
})
