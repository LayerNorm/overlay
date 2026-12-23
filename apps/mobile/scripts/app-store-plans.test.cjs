/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const test = require('node:test')
const ts = require('typescript')

const PERSONAL = 'com.layernorm.overlay_mobile.personal.monthly'
const TEAMS = 'com.layernorm.overlay_mobile.teams.monthly'
class OverlayApiError extends Error { constructor(message, status, code) { super(message); this.status = status; this.code = code } }

function load({ request, available = [], post = async () => ({ active: true }) }) {
  const state = { finished: [], posts: 0, listener: null, removed: 0 }
  const source = fs.readFileSync(path.join(__dirname, '../services/appStorePlansService.ts'), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 } }).outputText
  const result = { exports: {} }
  // Timers run at once, so retries and the Apple timeout take no test time.
  vm.runInNewContext(`(function(require,module,exports){${code}\n})`, { Error, setTimeout: fn => setImmediate(fn), clearTimeout: clearImmediate, encodeURIComponent })(id => id === 'expo-iap' ? {
    initConnection: async () => true, getAvailablePurchases: async () => available, isUserCancelledError: error => error.code === 'cancelled',
    finishTransaction: async ({ purchase }) => { state.finished.push(purchase.productId) },
    purchaseUpdatedListener: fn => { state.listener = fn; return { remove: () => { state.removed++ } } },
    purchaseErrorListener: () => ({ remove: () => { state.removed++ } }),
    requestPurchase: () => request(state),
  } : { OverlayApiError, appJson: async () => { state.posts++; return post(state) } }, result, result.exports)
  return { state, service: result.exports }
}
const plan = (productId, extra) => ({ productId, purchaseToken: 'signed', ...extra })

test('a purchase is applied, and the app is told as soon as Apple confirms it', async () => {
  const { service, state } = load({ request: async () => plan(PERSONAL) })
  let confirmedBeforePost = false
  const result = await service.buyAppStorePlan('ws', PERSONAL, 'token', () => { confirmedBeforePost = state.posts === 0 })
  assert.equal(result.startsAt, undefined)
  assert.equal(confirmedBeforePost, true)
  assert.deepEqual(state.finished, [PERSONAL])
  assert.equal(state.removed, 2)
})

test('a cheaper plan that starts at renewal finishes with its date instead of waiting forever', async () => {
  const running = plan(TEAMS, { expirationDateIOS: 123, renewalInfoIOS: { autoRenewPreference: PERSONAL } })
  for (const options of [{ request: async () => running }, { request: async () => null, available: [running] }]) {
    const { service } = load(options)
    assert.equal((await service.buyAppStorePlan('ws', PERSONAL, 'token')).startsAt, 123)
  }
})

test('an older purchase arriving meanwhile is not taken for the new one', async () => {
  const { service, state } = load({ request: async current => { current.listener(plan(TEAMS)); return plan(PERSONAL) } })
  await service.buyAppStorePlan('ws', PERSONAL, 'token')
  assert.deepEqual(state.finished, [PERSONAL])
})

test('a purchase Apple never confirms ends with an explanation', async () => {
  const { service } = load({ request: async () => null })
  await assert.rejects(service.buyAppStorePlan('ws', PERSONAL, 'token'), /hasn’t confirmed/)
})

test('a dropped connection after paying is retried, and a refusal is not', async () => {
  const flaky = load({ request: async () => plan(PERSONAL), post: async state => { if (state.posts < 3) throw new Error('offline'); return { active: true } } })
  await flaky.service.buyAppStorePlan('ws', PERSONAL, 'token')
  assert.equal(flaky.state.posts, 3)
  const refused = load({ request: async () => plan(PERSONAL), post: async () => { throw new OverlayApiError('No.', 409) } })
  await assert.rejects(refused.service.buyAppStorePlan('ws', PERSONAL, 'token'), /No\./)
  assert.equal(refused.state.posts, 1)
  assert.deepEqual(refused.state.finished, [])
})

test('a plan that pays for another workspace is reported before anyone buys', async () => {
  const { service } = load({ available: [plan(PERSONAL)], post: async () => { throw new OverlayApiError('Your Apple Account already pays for “Trest”.', 409, 'apple_plan_elsewhere') } })
  const claim = await service.claimAppStorePlan('ws')
  assert.equal(claim.active, false)
  assert.match(claim.elsewhere, /Trest/)
})
