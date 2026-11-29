import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  chatTabScopeFor, ensureTabConsent, isCurrentTabSharingOn, isTabRemoved, removeTab, roomTabScopeFor, setCurrentTabSharing, setShownTab,
  shareableTab, shownTab, tabMessageSent,
} from './current-tab-store'

const tab = { title: 'Page', url: 'https://example.com/' }
const other = { title: 'Other', url: 'https://other.example/' }
const saved = new Map<string, string>()
const storage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => { saved.set(key, value) },
}

function useWindow(localStorage: unknown) {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage } })
}

beforeEach(() => {
  saved.clear()
  useWindow(storage)
  setCurrentTabSharing(true)
  for (const scope of ['room:a', 'room:b']) {
    setShownTab(scope, null)
    tabMessageSent(scope)
  }
})

test('a message takes only the tab its own conversation is showing', () => {
  assert.equal(shownTab('room:a'), null)
  setShownTab('room:a', tab)
  assert.deepEqual(shownTab('room:a'), tab)
  assert.equal(shownTab('room:b'), null)
  assert.equal(shownTab(undefined), null)
  setShownTab('room:b', null)
  assert.deepEqual(shownTab('room:a'), tab)
  setShownTab('room:a', null)
  assert.equal(shownTab('room:a'), null)
})

test('a removed tab stays out when the person switches tabs, until a message is accepted', () => {
  setShownTab('room:a', tab)
  removeTab('room:a')
  assert.equal(shownTab('room:a'), null)
  setShownTab('room:a', other)
  assert.equal(shownTab('room:a'), null)
  assert.equal(isTabRemoved('room:b'), false)
  // A failed send does not call tabMessageSent, and neither does a message with no scope, such as a queued one.
  tabMessageSent(undefined)
  tabMessageSent('room:b')
  assert.equal(isTabRemoved('room:a'), true)
  tabMessageSent('room:a')
  assert.deepEqual(shownTab('room:a'), other)
})

test('turning sharing off takes effect at once and is remembered', () => {
  setShownTab('room:a', tab)
  setCurrentTabSharing(false)
  assert.equal(isCurrentTabSharingOn(), false)
  assert.equal(shownTab('room:a'), null)
  assert.equal(saved.get('overlay:share-current-tab'), 'off')
})

test('blocked storage still honours the choice, and never throws', () => {
  useWindow({
    getItem: () => { throw new Error('blocked') },
    setItem: () => { throw new Error('blocked') },
  })
  assert.equal(isCurrentTabSharingOn(), true)
  setCurrentTabSharing(false)
  assert.equal(isCurrentTabSharingOn(), false)
  useWindow(storage)
  setCurrentTabSharing(true)
})

test('chats share only with a message sent right away that is saved as text', () => {
  const chat = { chatId: 'c1', temporary: false, generating: false, blocked: false }
  assert.equal(chatTabScopeFor(chat), 'chat:c1')
  assert.equal(chatTabScopeFor({ ...chat, chatId: null }), 'chat:new')
  for (const off of ['temporary', 'generating', 'blocked']) assert.equal(chatTabScopeFor({ ...chat, [off]: true }), undefined)
})

test('a thread shows a chip only with one agent that Overlay runs', () => {
  const agent = { name: 'Atlas', harness: 'overlay' }
  assert.equal(roomTabScopeFor({ conversationId: 'a', agent }), 'room:a')
  assert.equal(roomTabScopeFor({ conversationId: 'a', agent: { ...agent, harness: 'mcp' } }), undefined)
  assert.equal(roomTabScopeFor({ conversationId: 'a', agent: { name: 'Still loading' } }), undefined)
  assert.equal(roomTabScopeFor({ conversationId: 'a', agent: null }), undefined)
})

test("Overlay's own pages and Chrome's are never offered", () => {
  assert.deepEqual(shareableTab({ ...tab, id: 4 }, 'https://overlay.works'), tab)
  assert.equal(shareableTab({ title: 'Chat', url: 'https://overlay.works/app' }, 'https://overlay.works'), null)
  assert.equal(shareableTab({ title: 'Extensions', url: 'chrome://extensions' }, 'https://overlay.works'), null)
  assert.equal(shareableTab(null, 'https://overlay.works'), null)
})

test('agreeing turns tab sharing on; declining, or having already agreed, leaves the switch alone', async () => {
  const consent = (status: boolean, answer: boolean) => {
    const calls: string[] = []
    return { calls, status: async () => status, request: async () => { calls.push('asked'); return answer } }
  }
  setCurrentTabSharing(false)
  const already = consent(true, true)
  assert.equal(await ensureTabConsent(already), true)
  assert.deepEqual(already.calls, [])
  assert.equal(isCurrentTabSharingOn(), false)
  assert.equal(await ensureTabConsent(consent(false, false)), false)
  assert.equal(isCurrentTabSharingOn(), false)
  assert.equal(await ensureTabConsent(consent(false, true)), true)
  assert.equal(isCurrentTabSharingOn(), true)
})
