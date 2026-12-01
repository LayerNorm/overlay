/* eslint-disable @typescript-eslint/no-require-imports */
require('./register-native-transcript-test-runtime.cjs')
require('tsx/cjs')
const assert = require('node:assert/strict')
const Module = require('node:module')
const test = require('node:test')
const React = require('../../../node_modules/react')
const { act, create } = require('../../../node_modules/react-test-renderer')
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const state = { signedIn: true, network: { isConnected: true, isInternetReachable: true }, queries: [], answer: null }
const convexClient = {
  api: {
    collaboration: { rooms: { search: 'rooms.search', messagePlace: 'rooms.messagePlace' } },
    chat: { personal: { search: 'personal.search' } },
  },
  queryConvex: async (query, args) => { state.queries.push([query, args]); return state.answer(args, query) },
}
const rn = {
  ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', TextInput: 'TextInput', View: 'View',
  FlatList: ({ data, renderItem, keyExtractor, ListFooterComponent }) => React.createElement('FlatList', null,
    data.map(item => React.createElement(React.Fragment, { key: keyExtractor(item) }, renderItem({ item }))), ListFooterComponent),
}
const jsxRuntime = require('../../../node_modules/react/jsx-runtime')
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  const mocks = {
    react: React, 'react/jsx-runtime': jsxRuntime, 'react-native': rn,
    '@react-native-community/netinfo': { useNetInfo: () => state.network },
    'lucide-react-native': { Search: 'Search' },
    '../../contexts/ConvexAuthProvider': { useNativeDataReady: () => state.signedIn },
    '../../hooks/useTheme': { useTheme: () => ({ theme: {} }) },
    '../shell/primitives': { T: props => React.createElement('T', props) },
    '../ui/NativePageSheet': { NativePageSheet: ({ visible, children, onClose, title }) => visible ? React.createElement('Sheet', { title, onClose }, children) : null },
    '../ui/primitives': { ListRow: props => React.createElement('ListRow', props) },
    './convexClient': convexClient,
  }
  if (Object.hasOwn(mocks, request)) return mocks[request]
  return originalLoad.call(this, request, parent, isMain)
}
const { ThreadSearchSheet } = require('../components/chat/ThreadSearchSheet.tsx')
const { roomSearch, personalChatSearch, findMatches } = require('../services/threadSearch.ts')
const { openRoomMessage } = require('../services/openRoomMessage.ts')
Module._load = originalLoad

const match = (id, values = {}) => ({
  messageId: id, turnId: 'turn-' + id, role: 'user', authorPrincipalId: 'p1', authorName: null, createdAt: 1_700_000_000_000, excerpt: 'Found  ' + id, ...values,
})
const wait = ms => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })

function reset(answer) {
  Object.assign(state, { signedIn: true, network: { isConnected: true, isInternetReachable: true }, queries: [], answer })
}

async function open(search, props = {}) {
  const opened = [], view = {}
  const element = values => React.createElement(ThreadSearchSheet, {
    open: true, onClose: () => opened.push('closed'), onOpenResult: id => opened.push(id), search, ...props, ...values,
  })
  await act(async () => { view.renderer = create(element({})) })
  return Object.assign(view, {
    opened,
    update: values => act(async () => { view.renderer.update(element(values)) }),
    type: async (text, ms = 260) => {
      await act(async () => { view.renderer.root.findByType('TextInput').props.onChangeText(text) })
      await wait(ms)
    },
    rows: () => view.renderer.root.findAllByType('ListRow').map(row => row.props),
    text: () => view.renderer.root.findAllByType('T').map(node => node.props.children).join(' | '),
    press: async (label) => {
      const button = view.renderer.root.findAllByType('Pressable').find(node => node.findByType('T').props.children === label)
      assert.ok(button, `No ${label} button in: ${view.text()}`)
      await act(async () => { button.props.onPress() })
    },
  })
}

test('room and personal searches send their own scope and open by message or by turn', async () => {
  reset(() => ({ matches: [match('m1', { role: 'assistant' })], cursor: 'next' }))
  assert.deepEqual(await roomSearch('ws', 'room')('hello', null), { cursor: 'next', matches: [{
    id: 'm1', key: 'm1', role: 'assistant', authorName: null, authorPrincipalId: 'p1', excerpt: 'Found  m1', createdAt: 1_700_000_000_000,
  }] })
  const personal = await personalChatSearch('ws', 'chat')('hello', 'page-2')
  assert.deepEqual([personal.matches[0].id, personal.matches[0].key, personal.matches[0].authorName], ['turn-m1', 'm1', 'Overlay'])
  assert.deepEqual(state.queries, [
    ['rooms.search', { workspaceId: 'ws', conversationId: 'room', query: 'hello', cursor: null }],
    ['personal.search', { workspaceId: 'ws', conversationId: 'chat', query: 'hello', cursor: 'page-2' }],
  ])
})

test('empty pages are skipped until there is a result, the end or a newer search', async () => {
  const pages = { start: { matches: [], cursor: 'a' }, a: { matches: [], cursor: 'b' }, b: { matches: [match('m1')], cursor: 'c' }, end: { matches: [], cursor: null } }
  const asked = []
  const search = async (_query, cursor) => { asked.push(cursor); return pages[cursor ?? 'start'] }
  assert.equal((await findMatches(search, 'x', null, () => true)).cursor, 'c')
  assert.deepEqual(asked, [null, 'a', 'b'])
  assert.deepEqual(await findMatches(search, 'x', 'end', () => true), { matches: [], cursor: null })
  asked.length = 0
  assert.equal(await findMatches(search, 'x', null, () => asked.length < 2), null)
  assert.deepEqual(asked, [null, 'a'], 'nothing more is read once the search changes')
})

test('results show who wrote them, load more, retry a failed page and open where they are', async () => {
  let failMore = true
  reset(({ cursor }) => {
    if (!cursor) return { matches: [match('m1'), match('m2', { excerpt: ' ' })], cursor: 'more' }
    if (failMore) throw new Error('Server Error')
    return { matches: [match('m3')], cursor: null }
  })
  const view = await open(roomSearch('ws', 'room'), { authorOf: () => 'Sam' })
  assert.equal(view.renderer.root.findByType('Sheet').props.title, 'Search in thread')
  assert.equal(view.text(), 'Search every message in this thread.')
  await view.type('  hello ')
  assert.deepEqual(state.queries.map(([, args]) => args.query), ['hello'])
  assert.deepEqual(view.rows().map(({ title, subtitle }) => [title.split(' · ')[0], subtitle]), [['Sam', 'Found m1'], ['Sam', 'Attachment']])
  assert.match(view.rows()[0].title, /^Sam · .*2023$/)
  await view.press('Show more results')
  assert.match(view.text(), /Couldn’t load more\. Try again/)
  assert.equal(view.rows().length, 2, 'a failed page keeps the results there are')
  failMore = false
  await view.press('Couldn’t load more. Try again')
  assert.deepEqual(view.rows().map(row => row.subtitle), ['Found m1', 'Attachment', 'Found m3'])
  assert.equal(view.text(), '')
  await act(async () => { view.rows()[2].onPress() })
  assert.deepEqual(view.opened, ['closed', 'm3'])
  await view.update({ open: false })
  await view.update({ open: true })
  assert.equal(view.text(), 'Search every message in this thread.', 'opening it again starts a new search')
})

test('no results, a failed search, offline and signed out each say what to do, and recover', async () => {
  reset(() => ({ matches: [], cursor: null }))
  const view = await open(roomSearch('ws', 'room'))
  await view.type('nothing')
  assert.equal(view.text(), 'No messages match “nothing”.')

  state.answer = () => { throw new Error('Server Error') }
  await view.type('broken')
  assert.equal(view.text(), 'Couldn’t search this thread. | Try again')
  state.answer = () => ({ matches: [match('m1')], cursor: null })
  await view.press('Try again')
  assert.equal(view.rows().length, 1)

  const count = state.queries.length
  state.network = { isConnected: true, isInternetReachable: false }
  await view.update({})
  assert.equal(view.text(), 'You’re offline. Connect to search this thread.')
  await view.type('while offline')
  assert.equal(state.queries.length, count, 'nothing is asked for while offline')
  state.network = { isConnected: true, isInternetReachable: true }
  await view.update({})
  await wait(260)
  assert.equal(view.rows().length, 1, 'the search runs once the connection is back')

  state.signedIn = false
  await view.update({})
  assert.equal(view.text(), 'Sign in to search this thread.')
  assert.equal(view.rows().length, 0, 'signing out hides the results')
  assert.equal(view.renderer.root.findByType('TextInput').props.editable, false)
})

test('a slow search never shows under a newer one, another thread or after closing', async () => {
  const waiting = new Map()
  reset(({ query, conversationId }) => new Promise((resolve) => {
    waiting.set(conversationId + ':' + query, id => resolve({ matches: [match(id)], cursor: null }))
  }))
  const view = await open(roomSearch('ws', 'room-a'))
  await view.type('first')
  assert.equal(view.renderer.root.findByType('ActivityIndicator').props.accessibilityLabel, 'Searching')
  await view.type('second')
  await act(async () => { waiting.get('room-a:second')('new') })
  await act(async () => { waiting.get('room-a:first')('old') })
  assert.deepEqual(view.rows().map(row => row.subtitle), ['Found new'])

  await view.type('third')
  await view.update({ search: roomSearch('ws', 'room-b') })
  await wait(260)
  await act(async () => { waiting.get('room-a:third')('other-room') })
  assert.equal(view.rows().length, 0)
  await act(async () => { waiting.get('room-b:third')('this-room') })
  assert.deepEqual(view.rows().map(row => row.subtitle), ['Found this-room'])

  await view.type('closing')
  await view.update({ open: false })
  await act(async () => { waiting.get('room-b:closing')('late') })
  await view.update({ open: true })
  assert.equal(view.rows().length, 0)
})

test('opening a result loads its page only in its own timeline, and never after a switch', async () => {
  const place = { createdAt: 5, insertedAt: 6 }
  const calls = []
  const window = { openAround: position => calls.push(position) }
  const args = { workspaceId: 'ws', conversationId: 'room' }
  reset(() => ({ ...place, threadRootMessageId: null }))
  assert.deepEqual(await openRoomMessage(() => window, args, null, 'm1'), { threadRootMessageId: null })
  assert.deepEqual(calls, [place])
  assert.deepEqual(state.queries, [['rooms.messagePlace', { ...args, messageId: 'm1' }]])
  state.answer = () => ({ ...place, threadRootMessageId: 'root' })
  assert.deepEqual(await openRoomMessage(() => window, args, null, 'reply'), { threadRootMessageId: 'root' })
  assert.equal(calls.length, 1, 'a reply is not in the main timeline')
  await openRoomMessage(() => window, args, 'root', 'reply')
  assert.equal(calls.length, 2)
  state.answer = () => null
  assert.equal(await openRoomMessage(() => window, args, null, 'deleted'), null)
  let current = window
  state.answer = () => { current = {}; return { ...place, threadRootMessageId: null } }
  assert.equal(await openRoomMessage(() => current, args, null, 'm1'), undefined)
  assert.equal(await openRoomMessage(() => undefined, args, null, 'm1'), undefined)
  assert.equal(calls.length, 2)
})
