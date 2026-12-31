import assert from 'node:assert/strict'
import test from 'node:test'
import { AVAILABLE_MODELS } from './model-data'
import { byokConnectionToChatModels, type ByokConnectionRow } from './byok-model-conversion'
import { modelGroups, modelWord, suggestedModel, workKindOf } from './model-suggestions'

const connection = (patch: Partial<ByokConnectionRow>): ByokConnectionRow => ({
  _id: 'c1', providerId: 'subscription:claude', authKind: 'subscription', subscriptionProvider: 'claude', scope: 'workspace', endpoint: '', displayName: 'Claude',
  enabledModelIds: ['claude-opus-4-7', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'], status: 'active', isDefault: false, isDeletable: true, ...patch,
})
const names = (list: ReadonlyArray<{ name: string }>) => list.map((model) => model.name)

test('a connected plan comes first and Overlay leaves out its maker', () => {
  const groups = modelGroups([...AVAILABLE_MODELS, ...byokConnectionToChatModels(connection({}))], 'code')
  assert.deepEqual(groups.map(({ name, source }) => [name, source]), [['Claude', 'plan'], ['Overlay models', 'overlay']])
  assert.equal(groups[0]!.suggested?.name, 'Claude Opus 5 5')
  assert.ok(!names(groups[0]!.short).includes('Claude Opus 4 7'), 'older models wait in All models')
  assert.ok(groups[1]!.models.every((model) => model.provider !== 'anthropic'))
})

test('Overlay offers up to six models, each from a different maker, newest of its line', () => {
  for (const kind of ['code', 'writing', 'research', 'numbers', 'general'] as const) {
    const [group] = modelGroups(AVAILABLE_MODELS, kind)
    assert.equal(group!.short.length, 6)
    assert.equal(new Set(group!.short.map((model) => model.provider)).size, 6, `${kind}: ${names(group!.short).join(', ')}`)
  }
  assert.equal(suggestedModel(AVAILABLE_MODELS, 'code')?.name, 'Claude Opus 5.5')
  assert.equal(suggestedModel(AVAILABLE_MODELS, 'general')?.name, 'GPT-6.1 Sol')
  assert.equal(suggestedModel(AVAILABLE_MODELS, 'research')?.name, 'Gemini 4 Argon')
})

test('one word helps to choose, and an older model has none', () => {
  const [group] = modelGroups(AVAILABLE_MODELS, 'general')
  const word = (name: string) => modelWord(AVAILABLE_MODELS.find((model) => model.name === name)!, group!)
  assert.equal(word('GPT-6.1 Sol'), 'Suggested')
  assert.equal(word('Claude Opus 5.5'), 'Smartest')
  assert.equal(word('Claude Opus 4.7'), '')
  assert.equal(word('Claude Haiku 5.5'), 'Fastest')
})

test('a key with models no line knows still shows and suggests one', () => {
  const [group] = modelGroups(byokConnectionToChatModels(connection({ authKind: 'api_key', providerId: 'custom', displayName: 'Lab', subscriptionProvider: undefined, enabledModelIds: ['lab-one', 'lab-two'] })), 'code')
  assert.equal(group!.source, 'key')
  assert.equal(group!.suggested?.name, 'Lab One')
  assert.equal(group!.short.length, 2)
})

test('a plan that needs reconnecting is never suggested', () => {
  assert.equal(suggestedModel(byokConnectionToChatModels(connection({ status: 'error' })), 'code'), null)
})

test('the kind of work is read from what an agent is told to do', () => {
  assert.equal(workKindOf('Ships code and reviews pull requests.'), 'code')
  assert.equal(workKindOf('Writes posts, pages and emails.'), 'writing')
  assert.equal(workKindOf('Finds answers and checks sources.'), 'research')
  assert.equal(workKindOf('Tracks spending and builds reports.'), 'numbers')
  assert.equal(workKindOf('Runs the team.'), 'general')
})

test('Grok 4.20 came before Grok 4.7', () => {
  const grok = (name: string) => ({ ...AVAILABLE_MODELS[0]!, id: `spacexai/${name.toLowerCase().replace(' ', '-')}`, name, provider: 'spacexai' })
  assert.equal(modelGroups([grok('Grok 4.20'), grok('Grok 4.7')], 'general')[0]!.short.at(0)?.name, 'Grok 4.7')
})
