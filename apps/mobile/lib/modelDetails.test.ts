import assert from 'node:assert/strict'
import test from 'node:test'
import { modelFacts, modelLine } from './modelDetails'

const base = { id: 'a', name: 'A', provider: 'x' }

test('an Overlay model says how fast it is and what it costs', () => {
  assert.equal(modelLine({ ...base, speedTier: 3, cost: 1 }), 'Fast · Low price')
  assert.equal(modelLine({ ...base, speedTier: 1, cost: 0 }), 'Slow · Free')
  assert.equal(modelLine(base), undefined)
})

test('a model on your own plan names the plan and never a made-up price', () => {
  const own = { ...base, connectionName: 'My plan', speedTier: 2 as const, cost: 0 as const, intelligence: 0 }
  assert.equal(modelLine(own), 'My plan')
  assert.deepEqual(modelFacts(own).map((fact) => fact.label), ['Uses', 'Can see pictures', 'Can think longer'])
})

test('an unmeasured skill score is left out', () => {
  assert.equal(modelFacts({ ...base, intelligence: 0 }).some((fact) => fact.label === 'Skill score'), false)
  assert.equal(modelFacts({ ...base, intelligence: 61.4 }).find((fact) => fact.label === 'Skill score')?.value, '61')
})
