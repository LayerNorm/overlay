/**
 * What a Convex deploy may change without breaking callers built against the previous version: agent turns pinned to
 * an older Vercel deployment, functions Convex already scheduled with old arguments, and open browser tabs. See
 * internal/develop/convex-workflow.md#function-contracts.
 */

/** A Convex validator as `exportArgs()` writes it. */
export type Validator =
  | { type: 'any' | 'null' | 'number' | 'bigint' | 'boolean' | 'string' | 'bytes' }
  | { type: 'literal'; value: unknown }
  | { type: 'id'; tableName: string }
  | { type: 'array'; value: Validator }
  | { type: 'record'; keys: Validator; values: { fieldType: Validator; optional?: boolean } | Validator }
  | { type: 'object'; value: Record<string, { fieldType: Validator; optional: boolean }> }
  | { type: 'union'; value: Validator[] }

export type FunctionSpec = { kind: 'query' | 'mutation' | 'action'; visibility: 'public' | 'internal'; args: Validator }
export type Contract = Record<string, FunctionSpec>
export type Allowance = { function: string; reason: string }

const SCALARS = new Set(['null', 'number', 'bigint', 'boolean', 'string', 'bytes'])

function literalType(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'object' && value && '$integer' in value) return 'bigint'
  return typeof value
}

function recordValue(values: { fieldType: Validator } | Validator): Validator {
  return 'fieldType' in values ? values.fieldType : values
}

/**
 * Why `next` rejects some value `previous` accepted, or null when it accepts all of them. Unions are compared member by
 * member, so splitting one object member across two can be reported even though it is safe; allow it when so.
 */
export function widenProblem(next: Validator, previous: Validator, at = 'args'): string | null {
  if (next.type === 'any') return null
  if (previous.type === 'union') {
    for (const member of previous.value) {
      const problem = widenProblem(next, member, at)
      if (problem) return problem
    }
    return null
  }
  if (next.type === 'union') {
    const problems = next.value.map(member => widenProblem(member, previous, at))
    return problems.includes(null) ? null : `${at} no longer accepts ${describe(previous)}`
  }
  if (previous.type === 'any') return `${at} now checks what it used to accept as anything`
  if (previous.type === 'literal') {
    if (next.type === 'literal') return JSON.stringify(next.value) === JSON.stringify(previous.value)
      ? null : `${at} no longer accepts ${describe(previous)}`
    return next.type === literalType(previous.value) ? null : `${at} no longer accepts ${describe(previous)}`
  }
  if (previous.type === 'id') {
    if (next.type === 'string') return null
    return next.type === 'id' && next.tableName === previous.tableName ? null : `${at} no longer accepts ${describe(previous)}`
  }
  if (next.type !== previous.type) return `${at} changed from ${describe(previous)} to ${describe(next)}`
  if (SCALARS.has(next.type)) return null
  if (next.type === 'array' && previous.type === 'array') return widenProblem(next.value, previous.value, `${at}[]`)
  if (next.type === 'record' && previous.type === 'record') {
    return widenProblem(next.keys, previous.keys, `${at} keys`)
      ?? widenProblem(recordValue(next.values), recordValue(previous.values), `${at} values`)
  }
  if (next.type === 'object' && previous.type === 'object') return objectProblem(next, previous, at)
  return `${at} changed from ${describe(previous)} to ${describe(next)}`
}

function objectProblem(
  next: Extract<Validator, { type: 'object' }>,
  previous: Extract<Validator, { type: 'object' }>,
  at: string,
): string | null {
  for (const [name, field] of Object.entries(previous.value)) {
    const now = next.value[name]
    // Convex rejects fields an object validator does not list, so a caller still sending this one would fail.
    if (!now) return `${at}.${name} was removed`
    if (field.optional && !now.optional) return `${at}.${name} became required`
    const problem = widenProblem(now.fieldType, field.fieldType, `${at}.${name}`)
    if (problem) return problem
  }
  for (const [name, field] of Object.entries(next.value)) {
    if (!previous.value[name] && !field.optional) return `${at}.${name} is new and required`
  }
  return null
}

function article(word: string): string {
  return `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`
}

function describe(validator: Validator): string {
  switch (validator.type) {
    case 'literal': return `the value ${JSON.stringify(validator.value)}`
    case 'id': return `an id in ${validator.tableName}`
    case 'array': return 'an array'
    case 'object': return 'an object'
    case 'record': return 'a record'
    case 'union': return 'one of several types'
    default: return article(validator.type)
  }
}

export type Break = { function: string; problem: string }

/** Every change in `next` that a caller of `previous` could trip over. Added functions and optional args are fine. */
export function contractBreaks(previous: Contract, next: Contract): Break[] {
  const breaks: Break[] = []
  for (const [name, before] of Object.entries(previous)) {
    const after = next[name]
    if (!after) {
      breaks.push({ function: name, problem: 'was removed or renamed' })
      continue
    }
    if (after.kind !== before.kind) breaks.push({ function: name, problem: `changed from ${article(before.kind)} to ${article(after.kind)}` })
    else if (before.visibility === 'public' && after.visibility === 'internal') {
      breaks.push({ function: name, problem: 'became internal, so the app can no longer call it' })
    } else {
      const problem = widenProblem(after.args, before.args)
      if (problem) breaks.push({ function: name, problem })
    }
  }
  return breaks.sort((a, b) => a.function.localeCompare(b.function))
}

/** One function per line, sorted, so the committed snapshot diffs function by function. */
export function formatContract(contract: Contract): string {
  const names = Object.keys(contract).sort()
  return `{\n${names.map(name => `  ${JSON.stringify(name)}: ${JSON.stringify(contract[name])}`).join(',\n')}\n}\n`
}
