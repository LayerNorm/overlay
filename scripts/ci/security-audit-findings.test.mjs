import assert from 'node:assert/strict'
import test from 'node:test'
import { productionPackages } from './bun-lock.mjs'
import { auditBase, auditFindings } from './security-audit-findings.mjs'

const today = '2026-12-02'
const packages = (...ids) => new Map(ids.map((id) => {
  const at = id.lastIndexOf('@')
  return [id, { name: id.slice(0, at), version: id.slice(at + 1), chains: [`app > ${id}`] }]
}))
const advisory = (id, range, severity = 'critical') => ({ url: `https://github.com/advisories/${id}`, severity, vulnerable_versions: range })
// Ranges in these tests are lists of versions.
const satisfies = (version, range) => range.split(',').includes(version)
const report = {
  spawn: [advisory('GHSA-spawn', '7.0.5,7.0.6'), advisory('GHSA-second', '7.0.6', 'high'), advisory('GHSA-small', '7.0.6', 'moderate')],
  match: [advisory('GHSA-match', '4.0.7')],
}
const audit = (installed, base, exceptions = []) => {
  const found = auditFindings({ report, installed, base, exceptions, today, satisfies })
  return Object.fromEntries(Object.entries(found).map(([kind, list]) => [kind, list.map(({ id, advisory: name }) => `${id} ${name}`)]))
}

test('a full audit fails for every high or critical problem, and nothing smaller', () => {
  assert.deepEqual(audit(packages('spawn@7.0.6', 'safe@1.0.0')), {
    failures: ['spawn@7.0.6 GHSA-spawn', 'spawn@7.0.6 GHSA-second'], existing: [], allowed: [],
  })
})

test('a problem the base already has does not block a change', () => {
  const result = audit(packages('spawn@7.0.6', 'new@1.0.0'), packages('spawn@7.0.6'))
  assert.deepEqual(result.failures, [])
  assert.deepEqual(result.existing, ['spawn@7.0.6 GHSA-spawn', 'spawn@7.0.6 GHSA-second'])
})

test('a change that adds a vulnerable package fails', () => {
  assert.deepEqual(audit(packages('spawn@7.0.6', 'match@4.0.7'), packages('spawn@7.0.6')).failures, ['match@4.0.7 GHSA-match'])
  assert.deepEqual(audit(packages('match@4.0.7'), packages('match@4.0.8')).failures, ['match@4.0.7 GHSA-match'], 'a downgrade adds the problem')
  assert.deepEqual(audit(packages('match@4.0.7'), new Map()).failures, ['match@4.0.7 GHSA-match'], 'a new workspace has no earlier packages')
})

test('replacing an affected version adds only its new problems, but a second affected copy is added', () => {
  const replaced = audit(packages('spawn@7.0.6'), packages('spawn@7.0.5'))
  assert.deepEqual(replaced, { failures: ['spawn@7.0.6 GHSA-second'], existing: ['spawn@7.0.6 GHSA-spawn'], allowed: [] })
  const copied = audit(packages('spawn@7.0.5', 'spawn@7.0.6'), packages('spawn@7.0.5'))
  assert.deepEqual(copied.failures, ['spawn@7.0.6 GHSA-spawn', 'spawn@7.0.6 GHSA-second'])
  assert.deepEqual(copied.existing, ['spawn@7.0.5 GHSA-spawn'])
})

test('replacing a version that has an exception needs a new review', () => {
  const ranges = { match: [advisory('GHSA-match', '4.0.6,4.0.7')] }
  const replace = (expires) => auditFindings({
    report: ranges, installed: packages('match@4.0.6'), base: packages('match@4.0.7'), today, satisfies,
    exceptions: [{ package: 'match@4.0.7', advisories: ['GHSA-match'], expires }],
  })
  assert.deepEqual(replace(today).failures.map(({ id }) => id), ['match@4.0.6'])
  assert.deepEqual(replace('2026-12-01').existing.map(({ id }) => id), ['match@4.0.6'], 'an expired one was already a problem')
})

test('moving a vulnerable development package into production adds the problem', () => {
  const lock = (kind) => ({
    workspaces: { '': { name: 'app', [kind]: { match: '4.0.7' } } },
    packages: { match: ['match@4.0.7', '', {}, 'sha512-x'] },
  })
  const before = productionPackages(lock('devDependencies'), [''])
  const after = productionPackages(lock('dependencies'), [''])
  assert.deepEqual(audit(after, before).failures, ['match@4.0.7 GHSA-match'])
})

test('exceptions cover one version and advisory until they expire', () => {
  const exception = (changes = {}) => [{ package: 'match@4.0.7', advisories: ['GHSA-match'], expires: today, ...changes }]
  const installed = packages('match@4.0.7')
  assert.deepEqual(audit(installed, undefined, exception()).allowed, ['match@4.0.7 GHSA-match'])
  for (const wrong of [{ expires: '2026-12-01' }, { package: 'match@4.0.6' }, { advisories: ['GHSA-other'] }]) {
    assert.deepEqual(audit(installed, undefined, exception(wrong)).failures, ['match@4.0.7 GHSA-match'])
    assert.deepEqual(audit(installed, packages(), exception(wrong)).failures, ['match@4.0.7 GHSA-match'], 'a new package needs a valid one too')
  }
  assert.deepEqual(audit(installed, installed, exception({ expires: '2026-12-01' })).existing, ['match@4.0.7 GHSA-match'])
})

test('only a missing base means a full audit; anything invalid is an error', () => {
  for (const none of [undefined, '', ' ', '0'.repeat(40)]) assert.equal(auditBase(none), null)
  assert.equal(auditBase('a'.repeat(40)), 'a'.repeat(40))
  for (const bad of ['main', 'HEAD~1', 'a'.repeat(39), '--upload-pack=x', `${'a'.repeat(40)}:x`]) assert.throws(() => auditBase(bad), /full commit SHA/)
})
