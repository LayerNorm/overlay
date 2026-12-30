/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const test = require('node:test')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
const clean = value => JSON.parse(JSON.stringify(value))
function load(file, mocks = {}, globals = {}) {
  const filename = path.resolve(root, file)
  const source = fs.readFileSync(filename, 'utf8')
  const result = { exports: {} }
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023, jsx: ts.JsxEmit.React } }).outputText
  vm.runInNewContext('(function(require,module,exports){' + output + '\n})', { console: { log() {}, error() {} }, Error, URL, URLSearchParams, Set, ...globals })(id => {
    if (Object.hasOwn(mocks, id)) return mocks[id]
    if (id.endsWith('.png')) return 1
    if (id === '@overlay/chat-core') return { ...load('../../packages/overlay-chat-core/src/visual-sequence.ts', mocks), ...load('../../packages/overlay-chat-core/src/messages.ts', mocks) }
    if (id === '@overlay/chat-core/assignment-text') return load('../../packages/overlay-chat-core/src/assignment-text.ts', mocks)
    if (id === '@layernorm/overlay-agent-bridge-protocol/run-questions') return load('../../packages/overlay-agent-bridge-protocol/src/run-questions.ts', mocks)
    assert.ok(id.startsWith('.'), 'Unexpected dependency: ' + id)
    const target = path.resolve(path.dirname(filename), id)
    return load(fs.existsSync(target) ? target : fs.existsSync(target + '.ts') ? target + '.ts' : target + '.tsx', mocks)
  }, result, result.exports)
  return result.exports
}
const react = { createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), memo: component => component, forwardRef: component => component, useMemo: fn => fn(), useState: value => [value, () => {}], useRef: value => ({ current: value }) }
react.default = react
const native = new Proxy({ StyleSheet: { create: styles => styles, flatten: style => style, hairlineWidth: 1 } }, { get: (target, key) => target[key] ?? key })
const ui = { react, 'react-native': native, 'lucide-react-native': native, 'react-native-enriched-markdown': { EnrichedMarkdownText: 'Markdown' }, '@expo/vector-icons': { Feather: 'Feather' }, 'expo-image': { Image: 'Image' }, 'react-native-reanimated': { default: { View: 'AnimatedView' }, FadeIn: { duration: () => null } }, '../../constants/theme': { spacing: {}, fontSize: {}, borderRadius: {} }, './GeneratedUiCard': { GeneratedUiCard: 'GeneratedUiCard' }, './ResponseMark': { ResponseMark: 'ResponseMark' }, '../navigation/NativeSegmented': { NativeSegmented: 'NativeSegmented' } }
function nodes(tree) { return !tree || typeof tree !== 'object' ? [] : [tree, ...tree.props.children.flat(Infinity).flatMap(nodes)] }
function texts(tree) { return !tree || typeof tree !== 'object' ? String(tree ?? '') : tree.props.children.flat(Infinity).map(texts).join(' ') }

test('chat sheets are opaque and tall without changing legacy glass sheets; empty content is safe', () => {
  const rn = new Proxy({ ...native }, { get: (target, key) => target[key] ?? key })
  const { BottomSheet } = load('components/ui/AppChrome.tsx', { ...ui, 'react-native': rn, './SheetModal': { SheetModal: 'SheetModal', SheetGrip: 'SheetGrip' }, '../../contexts/DrawerContext': { useDrawer: () => ({}) }, './GlassSurface': { GlassSurface: 'GlassSurface' }, '../navigation/NativeSegmented': { NativeSegmented: 'NativeSegmented' } })
  const props = { theme: { surface: '#fff', glassBg: 'rgba(255,255,255,0.5)' }, title: 'Model', visible: true, onClose() {}, children: null }
  const solid = nodes(BottomSheet({ ...props, solid: true, tall: true }))
  assert.equal(solid.filter(node => node.type === 'GlassSurface').length, 0)
  assert.ok(solid.some(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style.some(style => style?.backgroundColor === '#fff' && style.maxHeight === '92%')))
  const legacy = nodes(BottomSheet(props))
  assert.equal(legacy.filter(node => node.type === 'GlassSurface').length, 1)
  assert.ok(legacy.some(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style.some(style => style?.backgroundColor === props.theme.glassBg && style.maxHeight === '78%')))
})

test('model ordering follows shared web quality rather than names or provider alphabet', () => {
  const { modelSections, sortChatModels, resolveAutoModel } = load('lib/chatModels.ts')
  const models = [{ id: 'openai/gpt-5.4-mini', name: 'A', provider: 'openai' }, { id: 'claude-sonnet-4-6', name: 'B', provider: 'anthropic' }, { id: 'gemini-3.1-pro-preview', name: 'Z', provider: 'google' }, { id: 'anthropic/claude-opus-4.7', name: 'Y', provider: 'anthropic' }]
  assert.deepEqual(clean(sortChatModels(models).map(model => model.id)), ['anthropic/claude-opus-4.7', 'gemini-3.1-pro-preview', 'claude-sonnet-4-6', 'openai/gpt-5.4-mini'])
  const sections = modelSections(models, ['claude-sonnet-4-6'])
  assert.deepEqual(clean(sections.map(section => section.label)), ['Favorites', 'Anthropic', 'Google', 'OpenAI'])
  assert.equal(sections[1].models.length, 2)
  assert.equal(modelSections(models, [], 'nothing').length, 0)
  assert.equal(modelSections([], [], '').length, 0)
  assert.equal(modelSections(models, [], 'google')[0].models.length, 1)
  assert.equal(resolveAutoModel(models, 'claude-sonnet-4-6').id, 'claude-sonnet-4-6')
  assert.equal(resolveAutoModel(models).id, 'anthropic/claude-opus-4.7')
  assert.equal(resolveAutoModel([], 'missing'), undefined)
})

test('picker matches web: mode tabs, Recommended with Auto, rail of groups, star and check per row, locked rows', () => {
  const states = []
  const reactWithState = { ...react, useState: value => { states.push(value); return [value, () => {}] } }
  const mocks = { ...ui, react: reactWithState, 'react-native-svg': { default: 'Svg', Path: 'Path' }, '../shell/primitives': { T: 'T' }, '../ui/ChoiceSheet': { ChoiceSheet: 'ChoiceSheet' }, '../ui/Grouped': { Group: 'Group', GroupRow: 'GroupRow' }, '../../../../packages/overlay-llm-gateway/src/model-sorting': { DEFAULT_CURATED_CHAT_MODEL_IDS: ['m'] } }
  const { ModelPicker, pickerSections } = load('components/chat/ModelPicker.tsx', mocks)
  const calls = [], props = { theme: {}, models: [{ id: 'm', name: 'Plain', provider: 'openai' }, { id: 'n', name: 'Paid', provider: 'google', cost: 2 }], favoriteIds: [], selectedId: 'm', onFavorite: id => calls.push(id), onSelect: (...args) => calls.push(args), onAuto: () => calls.push('auto'), isLocked: model => (model.cost ?? 0) > 0 }
  assert.deepEqual(clean(pickerSections(props.models, ['n'], ['m']).map(section => [section.label, section.models.map(model => model.id)])), [['Recommended', ['m']], ['Favorites', ['n']], ['OpenAI', ['m']], ['Google', ['n']]])
  const subscribed = [...props.models, { id: 'byok/c1/m', name: 'Plain', provider: 'openai', connectionName: 'Codex', subscription: { connectionId: 'c1', scopeLabel: 'Personal' } }]
  assert.deepEqual(clean(pickerSections(subscribed, [], ['m']).map(section => [section.label, section.models.map(model => model.id)])), [['Recommended', ['m']], ['Favorites', []], ['Codex subscription', ['byok/c1/m']], ['OpenAI', ['m']], ['Google', ['n']]])
  const all = nodes(ModelPicker(props))
  assert.equal(JSON.stringify(all.find(node => node.type === 'NativeSegmented').props.options.map(option => option.value)), '["text","image","video"]')
  const buttons = all.filter(node => node.props?.accessibilityRole === 'button')
  const byLabel = label => buttons.find(node => node.props.accessibilityLabel === label)
  assert.deepEqual(clean(['Recommended', 'Favorites', 'OpenAI', 'Google'].map(label => Boolean(byLabel(label)))), [true, true, true, true])
  byLabel('Auto').props.onPress()
  byLabel('Add Plain to favorites').props.onPress()
  byLabel('Plain').props.onPress()
  assert.deepEqual(calls, ['auto', 'm', ['text', 'm']])
  assert.ok(nodes(byLabel('Plain')).some(node => node.props?.name === 'checkmark'))
  assert.ok(byLabel('About Plain'), 'each model says more about itself')
  assert.ok(!nodes(ModelPicker({ ...props, textOnly: true })).some(node => node.type === 'NativeSegmented'), 'an agent chooses from text models only')
  const google = nodes(ModelPicker(props)).find(node => node.props?.accessibilityLabel === 'Google')
  assert.ok(google, 'Google group is on the rail')
  for (const mode of ['image', 'video']) {
    const empty = nodes(ModelPicker({ ...props, mode }))
    assert.ok(empty.some(node => node.type === 'T' && texts(node).includes('No models available in this mode.')))
  }
  assert.ok(states.length > 0)
})

test('favorites tolerate corrupt/empty storage and discard non-string values', () => {
  const { parseFavoriteModels } = load('hooks/useFavoriteModels.ts', { react, '@react-native-async-storage/async-storage': {} })
  for (const value of [null, '', 'bad', '{}', 'null']) assert.deepEqual(clean(parseFavoriteModels(value)), [])
  assert.deepEqual(clean(parseFavoriteModels('["a",12,"a","b"]')), ['a', 'b'])
})

test('favorites queued before storage loads preserve saved values and stale reads cannot overwrite them', async () => {
  let state, finishRead
  let reads = 0
  const effects = [], writes = []
  const storage = { getItem: () => ++reads === 1 ? new Promise(resolve => { finishRead = resolve }) : Promise.resolve('["saved"]'), setItem: async (key, value) => { writes.push([key, value]) } }
  const { useFavoriteModels } = load('hooks/useFavoriteModels.ts', { react: { useCallback: fn => fn, useEffect: fn => effects.push(fn), useRef: value => ({ current: value }), useState: value => { state = value; return [value, next => { state = next }] } }, '@react-native-async-storage/async-storage': { __esModule: true, default: storage } })
  const hook = useFavoriteModels('viewer')
  effects[0]()
  hook.toggleFavorite('new')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(writes, [['overlay:favorite-models:v2:viewer', '["saved","new"]']])
  finishRead('["saved"]')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(clean(state.ids), ['saved', 'new'])
})

test('personal Convex submit preserves exact typed payload, nonce, scope and backend failures', async () => {
  let workspace = 'ws', failure, result = { conversationId: 'c', userMessageId: 'u' }
  const calls = [], watches = []
  const service = load('services/personalChatService.ts', { './modeState': { getCurrentMode: () => 'personal' }, './appApi': { getRequestWorkspaceId: () => workspace }, './convexClient': { api: { chat: { personal: { submit: 'submit', getExecution: 'execution' } } }, convexWorkspaceId: () => workspace, mutateConvex: async (ref, args) => { calls.push([ref, clean(args)]); if (failure) throw failure; return result }, subscribeConvex: (ref, args, value, error) => { const watch = { ref, args, value, error, stopped: false }; watches.push(watch); return () => { watch.stopped = true } } } })
  const turn = { conversationId: 'c', turnId: 'stable', modelId: 'model', mode: 'act', contentType: 'text', parts: [{ type: 'text', text: 'Hello' }], replyToTurnId: 'prior', replySnippet: 'Reply' }
  assert.equal((await service.submitPersonalTurn(turn)).conversationId, 'c')
  assert.deepEqual(calls[0], ['submit', { scope: 'personal', ...turn, workspaceId: 'ws' }])
  failure = new Error('denied'); await assert.rejects(service.submitPersonalTurn(turn), /denied/)
  workspace = 'other'; await assert.rejects(service.submitPersonalTurn(turn, 'ws'), /Workspace changed/)
  const values = [], errors = [], stop = service.watchPersonalExecution('ws', 'c', value => values.push(value), error => errors.push(error))
  watches[0].value({ run: null }); watches[0].value({ run: { id: 'run' } }); watches[0].error('offline'); stop()
  assert.deepEqual(clean(watches[0].args), { workspaceId: 'ws', conversationId: 'c' })
  assert.deepEqual(clean(values), [null, { id: 'run' }]); assert.deepEqual(errors, ['offline']); assert.equal(watches[0].stopped, true)
})

test('personal submit precedes HTTP act orchestration; temporary mode skips durable writes', async () => {
  const calls = []
  let failure
  const ai = load('services/aiService.ts', { '@react-native-async-storage/async-storage': {}, './appConfig': { AUTH_BASE_URL: 'https://isolated.invalid' }, './bootstrapService': { getAppBootstrap: async () => ({ chatModels: [] }) }, './convexClient': { convexWorkspaceId: () => 'ws' }, './personalChatService': { submitPersonalTurn: async (args, ws, signal) => { calls.push(['submit', clean(args), ws, signal]); if (failure) throw failure; return { conversationId: 'canonical' } } }, './appApi': { OverlayApiError: class OverlayApiError extends Error {}, getRequestWorkspaceId: () => 'ws', appXhrStreamSse: async function* (url, options) { calls.push(['http', url, clean(options)]); yield { type: 'text-delta', delta: 'Hello' } } } })
  const collect = async options => { const chunks = []; for await (const chunk of ai.chatStream('model', [{ role: 'user', content: 'Prompt', replyToTurnId: 'prior' }], options)) chunks.push(chunk); return chunks }
  const owner = new AbortController()
  const chunks = await collect({ turnId: 'nonce', conversationClientId: 'draft', indexedFileNames: ['file'], signal: owner.signal })
  assert.deepEqual(calls.map(call => call[0]), ['submit', 'http'])
  assert.equal(calls[0][1].turnId, 'nonce'); assert.equal(calls[0][1].parts[0].text, 'Prompt'); assert.equal(calls[0][1].replyToTurnId, 'prior')
  assert.equal(calls[0][3], owner.signal)
  assert.equal(calls[1][2].json.conversationId, 'canonical'); assert.equal(calls[1][2].headers['x-overlay-workspace-id'], 'ws')
  assert.equal(chunks[0].metadata.conversationId, 'canonical')
  calls.length = 0; await collect({ turnId: 'temp', temporaryChat: true }); assert.deepEqual(calls.map(call => call[0]), ['http'])
  calls.length = 0; failure = new Error('offline'); assert.equal((await collect({ turnId: 'nonce' })).at(-1).type, 'error'); assert.deepEqual(calls.map(call => call[0]), ['submit'])
  calls.length = 0; assert.equal((await collect({})).at(-1).type, 'error'); assert.equal(calls.length, 0)
})

test('stop request forwards the scoped partial assistant response', async () => {
  const calls = []
  const service = load('services/aiService.ts', {
    '@react-native-async-storage/async-storage': {},
    './appConfig': { AUTH_BASE_URL: 'https://isolated.invalid' },
    './bootstrapService': {},
    '../lib/chatModels': {},
    './convexClient': { convexWorkspaceId: () => 'ws' },
    './personalChatService': { submitPersonalTurn: async () => ({ conversationId: 'unused' }) },
    './appApi': {
      getRequestWorkspaceId: () => 'ws',
      appRequest: async (url, options) => { calls.push({ url, options }); return { ok: true } },
    },
  })
  const partialContent = 'visible partial response'
  const partialParts = [{ type: 'text', text: partialContent, storageOmittedParts: 0 }]
  await service.stopConversation('conversation-id', 'real-assistant-message-id', {
    workspaceId: 'ws', partialContent, partialParts,
  })
  assert.equal(calls[0].url, '/api/v1/conversations/stop')
  assert.deepEqual(clean(calls[0].options.json), {
    conversationId: 'conversation-id', messageId: 'real-assistant-message-id', partialContent, partialParts,
  })
})

test('a new chat before the plan has loaded is personal without Teams, and stays a workspace chat with it', async () => {
  for (const [tier, scope] of [['free', 'personal'], ['personal', 'personal'], ['teams', 'workspace'], [null, 'workspace']]) {
    const calls = []
    const service = load('services/personalChatService.ts', {
      './modeState': { getCurrentMode: () => 'workspace', getWorkspaceModeAvailable: () => null },
      './appApi': { getRequestWorkspaceId: () => 'ws' },
      '../../../src/shared/billing/billing-pricing': { tierHasWorkspaceScope: value => value === 'teams' || value === 'unlimited' },
      './convexClient': { api: { billing: { planTier: { forWorkspace: 'tier' } }, chat: { personal: { submit: 'submit' } } }, convexWorkspaceId: () => 'ws', queryConvex: async () => tier, mutateConvex: async (_ref, args) => { calls.push(args); return {} } },
    })
    await service.submitPersonalTurn({ turnId: 't' })
    assert.equal(calls[0].scope, scope)
  }
})

test('a chat the workspace cannot pay for says why and asks for a plan', async () => {
  class OverlayApiError extends Error { constructor(message, status) { super(message); this.status = status } get isBudgetExceeded() { return this.status === 402 } }
  const service = load('services/aiService.ts', {
    '@react-native-async-storage/async-storage': {}, './appConfig': {}, './bootstrapService': {}, '../lib/chatModels': {},
    './convexClient': { convexWorkspaceId: () => 'ws' }, './personalChatService': {},
    './appApi': { OverlayApiError, getRequestWorkspaceId: () => 'ws', appXhrStreamSse: async function* () { throw new OverlayApiError('Out of credit.', 402) } },
  })
  const chunks = []
  for await (const chunk of service.chatStream('model', [{ role: 'user', content: 'Hello' }], { temporaryChat: true, turnId: 'turn' })) chunks.push(chunk)
  assert.deepEqual(clean(chunks.at(-1)), { type: 'error', content: 'Out of credit.', reason: 'Out of credit.', needsPlan: true })
})

test('chatStream logs only a fixed diagnostic for transport failures', async () => {
  const logs = []
  const sentinel = 'Bearer secret-sentinel backend-body-sentinel'
  const service = load('services/aiService.ts', {
    '@react-native-async-storage/async-storage': {},
    './appConfig': { AUTH_BASE_URL: 'https://isolated.invalid' },
    './bootstrapService': {},
    '../lib/chatModels': {},
    './convexClient': { convexWorkspaceId: () => 'ws' },
    './personalChatService': { submitPersonalTurn: async () => ({ conversationId: 'unused' }) },
    './appApi': {
      OverlayApiError: class OverlayApiError extends Error {},
      getRequestWorkspaceId: () => 'ws',
      appXhrStreamSse: async function* () { throw new Error(sentinel) },
    },
  }, { console: { log() {}, error: (...args) => logs.push(args) } })
  const chunks = []
  for await (const chunk of service.chatStream('model', [{ role: 'user', content: 'Hello' }], { temporaryChat: true })) chunks.push(chunk)
  assert.equal(chunks.at(-1).type, 'error')
  assert.equal(chunks.at(-1).reason, undefined)
  assert.deepEqual(logs, [['[aiService] act failed']])
  assert.equal(JSON.stringify(logs).includes(sentinel), false)
})

test('stream blocks stay sequential, update tools in place and hold incomplete Markdown', () => {
  const { appendPersonalBlock, completePersonalBlocks } = load('lib/personalStream.ts')
  let blocks = []
  for (const chunk of [{ type: 'text', content: 'Intro.\n\nTail' }, { type: 'tool', toolCallId: 't', toolName: 'search', state: 'input-available' }, { type: 'text', content: 'After.\n\n```js\nopen' }, { type: 'tool', toolCallId: 't', state: 'output-available', output: 'done' }]) blocks = appendPersonalBlock(blocks, chunk)
  assert.deepEqual(clean(blocks.map(block => block.kind)), ['text', 'tool', 'text'])
  assert.equal(blocks[1].name, 'search'); assert.equal(blocks[1].state, 'output-available')
  assert.equal(completePersonalBlocks(blocks, true)[2].text, 'After.\n\n')
  assert.match(completePersonalBlocks(blocks, false)[2].text, /```js/)
})

test('assistant shows exactly one bottom mark while active, none when settled or errored', () => {
  const { MessageBubble } = load('components/chat/MessageBubble.tsx', { ...ui, '../../lib/openLink': { openLink: async () => {} } })
  for (const blocks of [undefined, [], [{ kind: 'text', text: 'First.\n\nPartial' }]]) {
    const message = { id: 'a', role: 'assistant', content: 'First.\n\nPartial', blocks, responses: [{ content: 'First.\n\nPartial', isLoading: true }] }
    const active = nodes(MessageBubble({ message, theme: {} }))
    assert.equal(active.filter(node => node.type === 'ResponseMark').length, 1)
    assert.equal(active.some(node => node.props.text === 'First.\n\nPartial'), false)
    const settled = nodes(MessageBubble({ message: { ...message, responses: [{ content: 'Done', isLoading: false }] }, theme: {} }))
    assert.equal(settled.filter(node => node.type === 'ResponseMark').length, 0)
  }
  const source = fs.readFileSync(path.join(root, 'components/chat/MessageBubble.tsx'), 'utf8')
  assert.doesNotMatch(source, /Thinking…|OVERLAY_LOGO|withRepeat|StreamingCursor/)
})

test('message actions keep edit/delete own only; a message that could not be sent is safe', () => {
  const { roomMessageActions } = load('lib/roomMessageActions.ts')
  const calls = []
  const rows = props => roomMessageActions({ mine: false, inThread: false, pinned: false, saved: false, hasText: true, run: value => calls.push(value), ...props }).flat()
  const labels = props => rows(props).map(row => row.label).join(' | ')
  assert.equal(labels({}), 'Reply | Start a thread | Copy | Copy link | Share | Pin | Save | Mark as unread | Report')
  assert.match(labels({ mine: true }), /Edit \| Delete$/)
  assert.equal(rows({ mine: true }).at(-1).destructive, true)
  rows({}).find(row => row.label === 'Pin').onPress(); assert.deepEqual(calls, ['pin'])
  assert.match(labels({ pinned: true, saved: true }), /Unpin \| Remove from saved/)
  assert.equal(labels({ mine: true, failed: true }), 'Try again | Copy')
  assert.doesNotMatch(labels({ inThread: true }), /thread|unread/)
  const source = fs.readFileSync(path.join(root, 'components/chat/RoomScreen.tsx'), 'utf8')
  assert.match(source, /channelComposerPlaceholder\(state.title\)/)
  const { channelComposerPlaceholder } = load('lib/roomMessages.ts')
  assert.equal(channelComposerPlaceholder('product'), 'Message #product')
  assert.equal(channelComposerPlaceholder('#product'), 'Message #product')
  assert.equal(channelComposerPlaceholder(''), 'Message #…')
})

test('a copied message link opens the app at that message', () => {
  const { messageLink } = load('lib/messageLink.ts')
  const { incomingRoute } = load('lib/incomingLinks.ts')
  const opens = more => incomingRoute(messageLink('https://overlay.works', { workspaceId: 'ws', conversationId: 'c1', messageId: 'm1', ...more }))
  assert.equal(opens({}), '/dm/c1?workspaceId=ws&message=m1')
  assert.equal(opens({ channel: true }), '/channel/c1?workspaceId=ws&message=m1')
  assert.equal(opens({ agentId: 'a1' }), '/dm/c1?workspaceId=ws&message=m1')
})

test('photos in one message always fit in one saved record, and server errors are never shown as they are', async () => {
  const { fitPhoto, MESSAGE_PHOTO_BUDGET, PHOTO_SIZES } = load('lib/photoFit.ts')
  const tried = []
  const render = async ({ edge }) => { tried.push(edge); return { dataUrl: 'x'.repeat(edge * 400) } }
  assert.equal((await fitPhoto(MESSAGE_PHOTO_BUDGET, render)).dataUrl.length, 1568 * 400)
  assert.deepEqual(tried, [1568])
  assert.ok((await fitPhoto(MESSAGE_PHOTO_BUDGET / 2, render)).dataUrl.length <= MESSAGE_PHOTO_BUDGET / 2)
  assert.equal((await fitPhoto(1, render)).dataUrl.length, PHOTO_SIZES.at(-1).edge * 400)
  const { errorText } = load('lib/errorText.ts')
  assert.equal(errorText(new Error('[Request ID: c986] Server Error'), 'Try again.'), 'Try again.')
  assert.equal(errorText(new Error('NOT_FOUND'), 'Try again.'), 'Try again.')
  assert.equal(errorText(new Error('Write a message first.'), 'Try again.'), 'Write a message first.')
})

test('lists put pinned rows first, then the newest, and say who wrote the last message only when it helps', () => {
  const { orderRows, previewLine } = load('lib/conversationOrder.ts')
  const rows = [{ id: 'a', at: 1 }, { id: 'b', at: 3 }, { id: 'c', at: 2 }]
  assert.equal(orderRows(rows, new Set(['a'])).map(row => row.id).join(), 'a,b,c')
  assert.equal(previewLine({ text: 'On my way', mine: true }, false), 'You: On my way')
  assert.equal(previewLine({ text: 'On my way', mine: false, authorName: 'Maya Chen', others: [{}] }, false), 'On my way')
  assert.equal(previewLine({ text: 'On my way', mine: false, authorName: 'Maya Chen', others: [] }, true), 'Maya: On my way')
  assert.equal(previewLine({ text: '', mine: true }, false), '')
})

test('a chat saved with a subscription model waits for the subscriptions and never moves to another model', () => {
  const { savedChatModel } = load('lib/chatModels.ts')
  const hosted = { id: 'claude-sonnet-4-6', name: 'Sonnet', provider: 'anthropic' }
  const connected = { id: 'byok/conn1/gpt-5.6-luna', name: 'Luna', provider: 'openai' }
  assert.equal(savedChatModel([hosted], connected.id, false).id, connected.id)
  assert.equal(savedChatModel([hosted, connected], connected.id, true).name, 'Luna')
  assert.equal(savedChatModel([hosted], connected.id, true), undefined)
  assert.equal(savedChatModel([hosted], 'gone-model', false), undefined)
})

test('a picture is kept only for the account that loaded it, and its full download is removed', async () => {
  let asked = 0
  const deleted = []
  const askedFor = []
  const image = { width: 10, height: 10, saveAsync: async () => ({ base64: 'UE5H' }) }
  const { loadTranscriptPicture } = load('services/transcriptPictureLoader.ts', {
    'expo-file-system': { File: class { constructor(uri) { this.uri = uri } delete() { deleted.push(this.uri) } } },
    'expo-image-manipulator': { ImageManipulator: { manipulate: () => ({ resize() {}, renderAsync: async () => image }) }, SaveFormat: { WEBP: 'webp' } },
    '../lib/cachedFile': { writeCacheFile: () => 'file:///cache/full' },
    './appApi': { appRequest: async (path, options) => { asked += 1; askedFor.push(options.forUserId); return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) } } },
    './appConfig': { AUTH_BASE_URL: 'https://isolated.invalid' },
  }, { URL, Uint8Array })
  const url = '/api/v1/files/one/content'
  await loadTranscriptPicture(url, 'ws', 'first')
  await loadTranscriptPicture(url, 'ws', 'first')
  assert.equal(asked, 1)
  await loadTranscriptPicture(url, 'ws', 'second')
  assert.equal(asked, 2)
  await loadTranscriptPicture(url, 'ws', 'first')
  assert.equal(asked, 3)
  assert.deepEqual(askedFor, ['first', 'second', 'first'])
  assert.deepEqual(deleted, Array(3).fill('file:///cache/full'))
})

test('a turn being sent stays as shown until its reply has words, then the live reply takes over', () => {
  const { withSendingTurn } = load('lib/sendingTurn.ts')
  const mine = { id: 'local-user', turnId: 't', role: 'user', content: 'Hi' }
  const waiting = { id: 't', turnId: 't', role: 'assistant', content: '', isStreaming: true }
  const saved = { id: 'saved-user', turnId: 't', role: 'user', content: 'Hi' }
  const empty = { id: 'saved-reply', turnId: 't', role: 'assistant', content: '', blocks: [] }
  assert.equal(withSendingTurn([saved, empty], [mine, waiting], { turnId: 't' }).map(item => item.id).join(), 'local-user,t')
  const written = { ...empty, content: 'Hello', blocks: [{ kind: 'text', text: 'Hello' }] }
  assert.equal(withSendingTurn([saved, written], [mine, waiting], { turnId: 't' }).map(item => item.id).join(), 'saved-user,saved-reply')
  assert.equal(withSendingTurn([saved, written], [saved, { ...written, content: 'Hel' }], { turnId: 't' })[1].content, 'Hello')
  assert.equal(withSendingTurn([saved, written], [mine, { ...waiting, content: 'Streamed here' }], { turnId: 't' })[1].content, 'Streamed here')
  assert.equal(withSendingTurn([saved], [], { turnId: 't' }).map(item => item.id).join(), 'saved-user')
  // Trying again: the first reply stays, and the new one shows its placeholder until its own saved copy has words.
  const again = { turnId: 't', replyId: 'again', variantIndex: 1 }
  const placeholder = { ...waiting, id: 'again', variantIndex: 1 }
  assert.equal(withSendingTurn([saved, written], [saved, written, placeholder], again).map(item => item.id).join(), 'saved-user,saved-reply,again')
  assert.equal(withSendingTurn([saved, written, { ...written, id: 'second', variantIndex: 1 }], [saved, written, placeholder], again).map(item => item.id).join(), 'saved-user,saved-reply,second')
})
