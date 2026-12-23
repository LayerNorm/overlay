/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const test = require('node:test')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')

function load(file, mocks) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText
  const loaded = { exports: {} }
  vm.runInNewContext('(function(require,module,exports){' + code + '\n})')(
    id => { assert.ok(Object.hasOwn(mocks, id), id); return mocks[id] }, loaded, loaded.exports)
  return loaded.exports
}

function service(saved = {}, { failReads = false, failWrites = false } = {}) {
  const storage = {
    getItem: async key => { if (failReads) throw new Error('blocked'); return saved[key] ?? null },
    setItem: async (key, value) => { if (failWrites) throw new Error('blocked'); saved[key] = value },
  }
  return load('services/aiConsentService.ts', { '@react-native-async-storage/async-storage': { __esModule: true, default: storage } })
}

test('permission is asked once per account and remembered on the device', async () => {
  const saved = {}
  const first = service(saved)
  assert.equal(first.getAiConsent('a'), 'loading')
  await first.loadAiConsent('a')
  assert.equal(first.getAiConsent('a'), 'needed')
  let notified = 0
  first.subscribeAiConsent(() => { notified += 1 })
  await first.giveAiConsent('a')
  assert.equal(first.getAiConsent('a'), 'given')
  assert.equal(notified, 1)

  const relaunched = service(saved)
  await relaunched.loadAiConsent('a')
  await relaunched.loadAiConsent('b')
  assert.equal(relaunched.getAiConsent('a'), 'given')
  assert.equal(relaunched.getAiConsent('b'), 'needed')
})

test('blocked storage asks again and never counts as permission', async () => {
  const blocked = service({}, { failReads: true, failWrites: true })
  await blocked.loadAiConsent('a')
  assert.equal(blocked.getAiConsent('a'), 'needed')
  await blocked.giveAiConsent('a')
  assert.equal(blocked.getAiConsent('a'), 'given')
})

test('nothing in the app mounts until permission is given', () => {
  let consent = 'loading'
  const calls = []
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: 'Fragment',
    useState: () => [null, () => {}], useEffect: effect => effect(), useSyncExternalStore: (_subscribe, read) => read(),
  }
  const { SessionGate } = load('components/shell/SessionGate.tsx', {
    react: { __esModule: true, ...react, default: react }, 'react-native': { View: 'View', ActivityIndicator: 'Spinner' },
    '../../contexts/AuthContext': { useAuth: () => ({ isAuthenticated: true, user: { id: 'a' }, signOut: async () => calls.push('sign-out') }) },
    '../../contexts/AppSessionContext': { useAppSession: () => ({ isInitialized: true }) },
    '../../hooks/useTheme': { useTheme: () => ({ theme: {} }) },
    '../../hooks/useCreateWorkspace': { useCreateWorkspace: () => ({}) },
    '../../services/aiConsentService': {
      getAiConsent: () => consent, subscribeAiConsent: () => () => {}, loadAiConsent: async () => {},
      giveAiConsent: async id => calls.push(id),
    },
    './AiConsentScreen': { AiConsentScreen: 'AiConsentScreen' },
    '../creatures/PillButton': { PillButton: 'PillButton' },
    './primitives': { Button: 'Button', T: 'T' }, './EntryScreens': { WorkspaceGate: 'WorkspaceGate' },
  })
  const render = () => SessionGate({ children: 'app' })
  assert.equal(render().type, 'View')
  consent = 'needed'
  const screen = render()
  assert.equal(screen.type, 'AiConsentScreen')
  screen.props.onAgree()
  screen.props.onSignOut()
  assert.deepEqual(calls, ['a', 'sign-out'])
  consent = 'given'
  assert.ok(JSON.stringify(render()).includes('app'))
})
