/**
 * Fails when a Convex change would break callers built against the version on main: agent turns pinned to an older
 * Vercel deployment, functions Convex already scheduled, and open browser tabs all call the new backend the moment it
 * deploys. Why and how to make a breaking change: internal/develop/convex-workflow.md#function-contracts.
 *
 *   bun run check:convex-contract          compare the code with the snapshot on the base (default origin/main)
 *   bun run check:convex-contract --write  rewrite the snapshot after a compatible change
 *
 * CONVEX_CONTRACT_BASE picks the base commit; CI passes the pull request, merge group or push base.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  contractBreaks, formatContract, type Allowance, type Contract, type FunctionSpec, type Validator,
} from './convex-function-contract-rules.ts'

const ROOT = process.cwd()
const CONVEX = join(ROOT, 'convex')
const SNAPSHOT = 'scripts/ci/convex-function-contract.json'
const ALLOWED = 'scripts/ci/convex-function-contract-allowed.json'
// Config files that define no functions and only load inside the Convex runtime.
const NOT_FUNCTIONS = new Set(['auth.config.ts', 'convex.config.ts'])

type Registered = {
  isQuery?: boolean; isMutation?: boolean; isAction?: boolean; isPublic?: boolean; isInternal?: boolean
  exportArgs?: () => string
}

function modules(dir: string): string[] {
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '_generated' || name === 'node_modules' ? [] : modules(path)
    if (!name.endsWith('.ts') || name.endsWith('.d.ts') || name.endsWith('.test.ts')) return []
    return NOT_FUNCTIONS.has(relative(CONVEX, path)) ? [] : [path]
  })
}

async function currentContract(): Promise<Contract> {
  const contract: Contract = {}
  for (const file of modules(CONVEX)) {
    const modulePath = relative(CONVEX, file).slice(0, -'.ts'.length).split(sep).join('/')
    let exported: Record<string, unknown>
    try {
      exported = await import(pathToFileURL(file).href) as Record<string, unknown>
    } catch (error) {
      throw new Error(`Could not load convex/${modulePath}.ts to read its functions: ${(error as Error).message}`)
    }
    for (const [name, value] of Object.entries(exported)) {
      const fn = value as Registered | null
      if (typeof fn?.exportArgs !== 'function') continue
      const kind: FunctionSpec['kind'] | null = fn.isQuery ? 'query' : fn.isMutation ? 'mutation' : fn.isAction ? 'action' : null
      if (!kind) continue
      contract[`${modulePath}:${name}`] = {
        kind,
        visibility: fn.isInternal ? 'internal' : 'public',
        args: JSON.parse(fn.exportArgs()) as Validator,
      }
    }
  }
  return contract
}

function git(...args: string[]) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
}

/** The snapshot on the base commit, or null when the base predates this check. */
function baseContract(base: string): Contract | null {
  let shown = git('show', `${base}:${SNAPSHOT}`)
  if (shown.status !== 0 && !shown.stderr.includes('does not exist')) {
    // CI checks out one commit.
    git('fetch', '--no-tags', '--depth=1', 'origin', base === 'origin/main' ? 'main:refs/remotes/origin/main' : base)
    shown = git('show', `${base}:${SNAPSHOT}`)
  }
  if (shown.status === 0) return JSON.parse(shown.stdout) as Contract
  if (shown.stderr.includes('does not exist') || shown.stderr.includes('exists on disk, but not in')) return null
  throw new Error(`Could not read ${SNAPSHOT} at ${base}:\n${shown.stderr}`)
}

async function main() {
  const contract = await currentContract()
  const formatted = formatContract(contract)
  if (process.argv.includes('--write')) {
    writeFileSync(join(ROOT, SNAPSHOT), formatted)
    console.log(`Wrote ${Object.keys(contract).length} Convex functions to ${SNAPSHOT}.`)
    return
  }
  let failed = false
  const committed = existsSync(join(ROOT, SNAPSHOT)) ? readFileSync(join(ROOT, SNAPSHOT), 'utf8') : ''
  if (committed !== formatted) {
    console.error(`${SNAPSHOT} does not match the Convex functions. Run \`bun run check:convex-contract --write\` and commit it.`)
    failed = true
  }
  const requested = process.env.CONVEX_CONTRACT_BASE?.trim()
  // A push that creates the branch has no previous commit; compare with main instead.
  const base = requested && !/^0+$/.test(requested) ? requested : 'origin/main'
  const previous = baseContract(base)
  if (!previous) {
    console.log(`No ${SNAPSHOT} at ${base}, so there is nothing to compare with yet.`)
  } else {
    const allowed = JSON.parse(readFileSync(join(ROOT, ALLOWED), 'utf8')) as Allowance[]
    const allowedNames = new Set(allowed.map(entry => entry.function))
    const breaks = contractBreaks(previous, contract)
    const blocking = breaks.filter(entry => !allowedNames.has(entry.function))
    for (const entry of breaks.filter(entry => allowedNames.has(entry.function))) {
      console.log(`Allowed: ${entry.function} ${entry.problem}`)
    }
    if (blocking.length > 0) {
      failed = true
      console.error(`These Convex changes would break callers built against ${base}: agent turns still running on`
        + ' an older deployment, scheduled functions and open tabs.')
      for (const entry of blocking) console.error(`  ${entry.function} ${entry.problem}`)
      console.error('Keep the old shape (add, don\'t change), or follow internal/develop/convex-workflow.md#function-contracts'
        + ` and list the function in ${ALLOWED} with the reason.`)
    } else {
      console.log(`Convex functions stay compatible with ${base} (${Object.keys(contract).length} checked).`)
    }
  }
  if (failed) process.exit(1)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
