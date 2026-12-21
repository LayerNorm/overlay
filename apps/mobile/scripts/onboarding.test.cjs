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
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const loaded = { exports: {} }
  vm.runInNewContext('(function(require,module,exports){' + code + '\n})')(
    id => { assert.ok(Object.hasOwn(mocks, id), id); return mocks[id] }, loaded, loaded.exports)
  return loaded.exports
}

// Values from the vm context have its prototypes; compare them as plain data.
const plain = (value) => JSON.parse(JSON.stringify(value))
const rules = load('lib/onboarding.ts')

function storage() {
  const values = new Map()
  return { values, getItem: async (key) => values.get(key) ?? null, setItem: async (key, value) => { values.set(key, value) } }
}

function service(responses, store = storage()) {
  const calls = []
  const appJson = async (url, options = {}) => {
    calls.push({ url, ...options })
    const next = responses.shift()
    if (next instanceof Error) throw next
    return next
  }
  const mod = load('services/onboardingService.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: store },
    './appApi': { appJson },
    './overlayClient': { mobileOverlayAppClient: {} },
    '../lib/onboarding': rules,
  })
  return { mod, calls, store }
}

test('setup shows only for a session the server reports as unfinished', () => {
  assert.equal(rules.shouldShowOnboarding({ completed: false, session: null }), true)
  assert.equal(rules.shouldShowOnboarding({ completed: false, session: { step: 'heard' } }), true)
  assert.equal(rules.shouldShowOnboarding({ completed: true, session: null }), false)
  assert.equal(rules.shouldShowOnboarding(null), false)
  assert.equal(rules.shouldShowOnboarding(undefined), false)
})

test('a new workspace opens setup when the person has not done it, scoped to that workspace', async () => {
  const { mod, calls } = service([{ completed: false, session: null }])
  assert.equal(await mod.needsOnboarding('user_1', 'ws_new'), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/v1/onboarding/session')
  assert.equal(calls[0].method, 'GET')
  assert.equal(calls[0].workspaceId, 'ws_new')
})

test('finished or skipped setup is remembered and never reopens', async () => {
  const { mod, calls, store } = service([{ completed: true, session: null }])
  assert.equal(await mod.needsOnboarding('user_1', 'ws_1'), false)
  assert.equal(store.values.get('overlay-onboarding-seen:user_1'), '1')
  assert.equal(await mod.needsOnboarding('user_1', 'ws_2'), false)
  assert.equal(calls.length, 1, 'the remembered answer skips the server')
})

test('setup never blocks the app: errors and a missing workspace fail open', async () => {
  const mismatch = Object.assign(new Error('Onboarding is already in progress in another workspace'), { status: 409, code: 'workspace_mismatch' })
  const { mod, store } = service([mismatch])
  assert.equal(await mod.needsOnboarding('user_1', 'ws_other'), false)
  assert.equal(store.values.size, 0, 'a failure is not remembered as done')
  assert.equal(await mod.needsOnboarding('user_1', null), false)
})

test('Skip records setup as done on the server, then on the device', async () => {
  const { mod, calls, store } = service([{ ok: true, persistedToConvex: true }])
  await mod.skipOnboarding('user_1', 'ws_1')
  assert.deepEqual(plain(calls), [{ url: '/api/v1/onboarding/complete', method: 'POST', workspaceId: 'ws_1', json: {} }])
  assert.equal(store.values.get('overlay-onboarding-seen:user_1'), '1')
})

test('a Skip the server refuses is not remembered, so setup resumes next time', async () => {
  const { mod, store } = service([new Error('HTTP 503')])
  await assert.rejects(mod.skipOnboarding('user_1', 'ws_1'))
  assert.equal(store.values.size, 0)
})

test('Finish sends the finish action with the saved task, starting it or not', async () => {
  const session = { workspaceId: 'ws_1', runId: 'run', revision: 7, taskId: 'task_1', taskDraft: 'Plan my week', conversationId: 'c', agentPrincipalId: 'p_overlay' }
  const updates = []
  const responses = [{ completed: true, session: { ...session, step: 'complete' } }]
  const calls = []
  const mod = load('services/onboardingService.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: storage() },
    './appApi': { appJson: async (url, options) => { calls.push({ url, ...options }); return responses.shift() } },
    './overlayClient': { mobileOverlayAppClient: { work: { update: async (id, body, init) => { updates.push({ id, body, init }); return {} } } } },
    '../lib/onboarding': rules,
  })
  const result = await mod.finishWithDraft(session, () => {})
  assert.equal(result.completed, true)
  assert.deepEqual(plain(calls[0].json), { action: 'finish', runId: 'run', revision: 7, taskId: 'task_1', start: false })
  assert.equal(updates[0].body.title, 'Plan my week')
  assert.equal(new Headers(updates[0].init.headers).get('idempotency-key'), 'onboarding:run:edit-task-7')

  responses.push({ completed: true, session: { ...session, step: 'complete' } })
  await mod.startFirstTask({ ...session, taskAgentPrincipalId: 'p_chief' }, () => {})
  assert.deepEqual(plain(updates.at(-1).body), { assigneePrincipalId: 'p_chief' })
  assert.deepEqual(plain(calls.at(-1).json), { action: 'finish', runId: 'run', revision: 7, taskId: 'task_1' })
})

test('steps mirror the web on a phone: questions, desktop-only steps passed over, then the first task', () => {
  assert.deepEqual(plain(rules.onboardingStepView({ step: 'heard' })), { kind: 'question', multiple: false })
  assert.deepEqual(plain(rules.onboardingStepView({ step: 'daily' })), { kind: 'question', multiple: true })
  for (const step of ['employees', 'connections', 'external', 'memories', 'teammates', 'tour']) {
    assert.deepEqual(plain(rules.onboardingStepView({ step })), { kind: 'continue' })
  }
  assert.deepEqual(plain(rules.onboardingStepView({ step: 'complete' })), { kind: 'complete' })
  assert.deepEqual(plain(rules.onboardingStepView({ step: 'task' })), { kind: 'task', billing: 'draft' })
  assert.equal(rules.onboardingAcceptsTyping({ step: 'name' }), true)
  assert.equal(rules.onboardingAcceptsTyping({ step: 'task' }), true)
  assert.equal(rules.onboardingAcceptsTyping({ step: 'task', taskDraft: 'x' }), false)
  assert.equal(rules.onboardingAcceptsTyping({ step: 'employees' }), false)
})

test('the first task starts when the workspace can run work, otherwise offers an App Store plan or asks an admin', () => {
  const draft = { taskDraft: 'Plan my week' }
  const access = (state, canExecute = false) => ({ state, canExecute })
  assert.equal(rules.taskBillingView(draft, null), 'loading')
  assert.equal(rules.taskBillingView(draft, { canManage: true, executionAccess: access('ready', true) }), 'ready')
  assert.equal(rules.taskBillingView(draft, { canManage: false }), 'ready', 'no billing gate (self-hosted) can run work')
  assert.equal(rules.taskBillingView(draft, { canManage: true, executionAccess: access('subscription_required') }), 'choose_plan')
  assert.equal(rules.taskBillingView(draft, { canManage: false, executionAccess: access('subscription_required') }), 'ask_admin')
  assert.equal(rules.taskBillingView(draft, { canManage: true, executionAccess: access('payment_pending') }), 'pending')
  assert.equal(rules.taskBillingView(draft, { canManage: true, executionAccess: access('budget_exhausted') }), 'recovery')
  assert.equal(rules.taskBillingView(draft, { canManage: false, executionAccess: access('billing_suspended') }), 'ask_admin')
})
