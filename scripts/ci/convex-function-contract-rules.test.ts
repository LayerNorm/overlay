import assert from 'node:assert/strict'
import test from 'node:test'
import { contractBreaks, type Contract, type Validator } from './convex-function-contract-rules.ts'

const str: Validator = { type: 'string' }
const field = (fieldType: Validator, optional = false) => ({ fieldType, optional })
const object = (value: Record<string, ReturnType<typeof field>>): Validator => ({ type: 'object', value })
const fn = (args: Validator, kind: 'query' | 'mutation' | 'action' = 'mutation', visibility: 'public' | 'internal' = 'public') =>
  ({ kind, visibility, args })
const problems = (previous: Contract, next: Contract) => contractBreaks(previous, next).map(entry => entry.problem)

test('adding a function or an optional argument is safe', () => {
  const before = { 'a:f': fn(object({ id: field(str) })) }
  assert.deepEqual(problems(before, { ...before, 'a:g': fn(object({})) }), [])
  assert.deepEqual(problems(before, { 'a:f': fn(object({ id: field(str), note: field(str, true) })) }), [])
})

test('a removed function, a new required argument and a removed argument break old callers', () => {
  const before = { 'a:f': fn(object({ id: field(str), note: field(str, true) })) }
  assert.deepEqual(problems(before, {}), ['was removed or renamed'])
  assert.deepEqual(problems(before, { 'a:f': fn(object({ id: field(str), note: field(str, true), why: field(str) })) }),
    ['args.why is new and required'])
  assert.deepEqual(problems(before, { 'a:f': fn(object({ id: field(str) })) }), ['args.note was removed'])
  assert.deepEqual(problems(before, { 'a:f': fn(object({ id: field(str), note: field(str) })) }), ['args.note became required'])
})

test('kind and visibility changes break callers, but loosening to public does not', () => {
  const before = { 'a:f': fn(object({}), 'mutation', 'internal') }
  assert.deepEqual(problems(before, { 'a:f': fn(object({}), 'action', 'internal') }), ['changed from a mutation to an action'])
  assert.deepEqual(problems(before, { 'a:f': fn(object({}), 'mutation', 'public') }), [])
  assert.deepEqual(problems({ 'a:f': fn(object({})) }, { 'a:f': fn(object({}), 'mutation', 'internal') }),
    ['became internal, so the app can no longer call it'])
})

test('types may widen but not narrow', () => {
  const literal = (value: unknown): Validator => ({ type: 'literal', value })
  const union = (...value: Validator[]): Validator => ({ type: 'union', value })
  const arg = (type: Validator) => ({ 'a:f': fn(object({ x: field(type) })) })
  assert.deepEqual(problems(arg(literal('a')), arg(union(literal('a'), literal('b')))), [])
  assert.deepEqual(problems(arg(union(literal('a'), literal('b'))), arg(literal('a'))), ['args.x no longer accepts the value "b"'])
  assert.deepEqual(problems(arg({ type: 'id', tableName: 'files' }), arg(str)), [])
  assert.deepEqual(problems(arg(str), arg({ type: 'id', tableName: 'files' })), ['args.x changed from a string to an id in files'])
  assert.deepEqual(problems(arg(literal('a')), arg(str)), [])
  assert.deepEqual(problems(arg(str), arg({ type: 'any' })), [])
  assert.deepEqual(problems(arg({ type: 'any' }), arg(str)), ['args.x now checks what it used to accept as anything'])
  assert.deepEqual(problems(arg({ type: 'array', value: str }), arg({ type: 'array', value: { type: 'number' } })),
    ['args.x[] changed from a string to a number'])
  assert.deepEqual(problems(arg(object({ y: field(str) })), arg(object({ y: field(str), z: field(str) }))),
    ['args.x.z is new and required'])
})
