/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const test = require('node:test')
const ts = require('typescript')
const root = path.resolve(__dirname, '..')
function load(file, mocks = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText
  const loaded = { exports: {} }
  vm.runInNewContext('(function(require,module,exports){' + code + '\n})')(
    id => { assert.ok(Object.hasOwn(mocks, id), id); return mocks[id] }, loaded, loaded.exports)
  return loaded.exports
}
test('only the typed 409 denotes workspace setup, never auth or server failures', () => {
  const { isWorkspaceSetupRequired } = load('services/workspaceSetup.ts')
  assert.equal(isWorkspaceSetupRequired({ status: 409, code: 'workspace_setup_required' }), true)
  for (const error of [null, undefined, new Error('workspace_setup_required'), {},
    { status: 500, code: 'workspace_setup_required' }, { status: 401 }, { status: 409, code: 'other' }]) {
    assert.equal(isWorkspaceSetupRequired(error), false)
  }
})
function gate(session, { pathname = '/', consent = true, calls = [] } = {}) {
  const WorkspaceGate = () => null
  const AiConsentScreen = () => null
  const react = { createElement: (type, props, ...children) => ({ type, props, children }), Fragment: 'Fragment', useState: () => [null, () => {}] }
  const { SessionGate } = load('components/shell/SessionGate.tsx', {
    react: { ...react, default: react },
    'react-native': { View: 'View', ActivityIndicator: 'Spinner', Alert: { alert: () => {} } },
    'expo-router': { usePathname: () => pathname },
    '../../contexts/AuthContext': { useAuth: () => ({ isAuthenticated: true, signOut: async () => {}, user: { id: 'viewer' } }) },
    '../../contexts/AppSessionContext': { useAppSession: () => ({ refresh: async () => {}, ...session }) },
    '../../hooks/useTheme': { useTheme: () => ({ theme: {} }) },
    '../../hooks/useAiConsent': { useAiConsent: () => consent },
    '../../lib/confirmAccountDeletion': { confirmAccountDeletion: id => calls.push(['delete', id]) },
    '../../services/aiConsentService': { setAiConsent: async (...args) => calls.push(['consent', ...args]) },
    './primitives': { Button: 'Button', T: 'T' },
    './EntryScreens': { WorkspaceGate, AiConsentScreen },
  })
  return { view: SessionGate({ children: 'app' }), WorkspaceGate, AiConsentScreen, calls }
}
test('an account without a workspace can retry, leave, delete itself or accept an invitation', () => {
  const session = { isInitialized: false, workspaceSetupRequired: true, error: 'Workspace setup required' }
  const blocked = gate(session)
  assert.equal(blocked.view.type, blocked.WorkspaceGate)
  for (const action of ['onRetry', 'onSignOut', 'onDeleteAccount']) assert.equal(typeof blocked.view.props[action], 'function')
  blocked.view.props.onDeleteAccount()
  assert.deepEqual([...blocked.calls[0]], ['delete', 'viewer'])
  assert.equal(gate(session, { pathname: '/invitations/one' }).view.type, 'Fragment')
  assert.equal(gate({ ...session, workspaceSetupRequired: false }).view.type, 'View')
})
test('the app stays closed until this account allows AI data sharing', () => {
  const session = { isInitialized: true, workspaceSetupRequired: false, error: null }
  assert.equal(gate(session, { consent: null }).view.type, 'View')
  const asked = gate(session, { consent: false })
  assert.equal(asked.view.type, asked.AiConsentScreen)
  asked.view.props.onAllow()
  assert.deepEqual([...asked.calls[0]], ['consent', 'viewer', true])
  assert.equal(gate(session).view.type, 'Fragment')
})
test('the workspace and consent screens never point to a purchase', () => {
  const source = fs.readFileSync(path.join(root, 'components/shell/EntryScreens.tsx'), 'utf8')
  assert.doesNotMatch(source, /getoverlay|pricing|checkout|subscribe|upgrade/i)
})
test('every mobile API request asks for existing workspaces only', () => {
  const source = fs.readFileSync(path.join(root, 'services/appApi.ts'), 'utf8')
  assert.equal(source.split("headers.set(EXISTING_WORKSPACE_ONLY_HEADER, '1')").length - 1, 2)
})
test('nothing covers the setup or invitation screen when there is no workspace', () => {
  const source = fs.readFileSync(path.join(root, 'components/shell/AppShell.tsx'), 'utf8')
  assert.match(source, /workspaceSetupRequired && !boot \? null/)
})
