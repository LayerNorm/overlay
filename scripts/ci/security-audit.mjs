#!/usr/bin/env bun
/**
 * Production dependency audit gate (`bun run security:audit`).
 *
 * `bun audit` checks every package in the shared lockfile, including the dev
 * tooling of every app, and cannot leave dev dependencies out. This gate walks
 * bun.lock from the chosen workspaces' production dependencies, keeps the exact
 * versions they install, and fails on any high or critical advisory affecting one
 * of those versions unless it is listed in AUDIT_EXCEPTIONS below. Exceptions are
 * narrow (one package version, named advisories), carry a reason, and expire: an
 * expired exception fails the gate so it cannot silently become permanent.
 * Fix with overrides or upgrades whenever possible.
 *
 * CI sets AUDIT_BASE_SHA on pull requests, merge groups and pushes. It then fails
 * only for problems the change adds and warns about the rest. Without it, every
 * problem fails: the daily audit of main, release checks and local runs.
 *
 * Usage: bun scripts/ci/security-audit.mjs [--workspace <dir>]...
 * Without --workspace it audits the web app: the root, apps/admin and every
 * workspace package they reach.
 */
import { spawnSync } from 'node:child_process'
import { parseBunLock, productionPackages, readBunLock, REPOSITORY_ROOT } from './bun-lock.mjs'
import { auditBase, auditFindings } from './security-audit-findings.mjs'

const TODAY = new Date().toISOString().slice(0, 10)

// GHSA-25mm-r35j-6hgm (tar sync-stream extraction hangs after a failing entry;
// tar >=7.5.22 <8.0.0, fixed only in the tar 8 rewrite). Our only production copy
// comes from e2b, which still requires tar ^7 in its latest release and imports
// it only for the async `create` that uploads Template build context. We use
// e2b's Sandbox, never Template builds, and nothing we ship extracts archives
// with UnpackSync or `x({ sync: true })`. Remove when e2b allows tar 8 or a
// patched tar 7 is published.
const AUDIT_EXCEPTIONS = [
  {
    package: 'tar@7.5.22',
    advisories: ['GHSA-25mm-r35j-6hgm'],
    expires: '2026-12-15',
    reason: 'e2b uses only async tar create for Template builds, which we do not run; the vulnerable sync extraction is never reached.',
  },
]

const args = process.argv.slice(2)
const selected = []
for (let i = 0; i < args.length; i++) if (args[i] === '--workspace') selected.push(args[++i].replace(/\/$/, ''))
const baseSha = auditBase(process.env.AUDIT_BASE_SHA)
const roots = selected.length > 0 ? selected : ['', 'apps/admin']
const installed = productionPackages(readBunLock(), roots)

const audit = spawnSync('bun', ['audit', '--json'], { cwd: REPOSITORY_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
let report
try {
  report = JSON.parse(audit.stdout)
} catch {
  console.error('bun audit did not return JSON:\n', audit.stderr || audit.stdout)
  process.exit(1)
}

const findings = auditFindings({
  report,
  installed,
  base: basePackages(),
  exceptions: AUDIT_EXCEPTIONS,
  today: TODAY,
  satisfies: (version, range) => Bun.semver.satisfies(version, range),
})
const scope = roots.map((dir) => dir || '(root)').join(', ')

for (const { id, advisory, expired } of findings.allowed) console.log(`allowed (reviewed exception) ${id} until ${expired}: ${advisory}`)
for (const { id, advisory } of findings.existing) {
  const message = `${id}: ${advisory} was there before this change, so it doesn't block it. It still needs a fix: the daily audit of main fails until then.`
  console.log(process.env.GITHUB_ACTIONS ? `::warning title=Existing vulnerability::${message}` : `warning: ${message}`)
}
if (findings.failures.length > 0) {
  console.error(`High or critical production advisories without a valid exception${baseSha ? ', added by this change' : ''} (${scope}):`)
  for (const { id, advisory, chains, expired } of findings.failures) {
    console.error(`  ${id}: ${advisory}${expired ? ` (exception expired ${expired})` : ''}\n      ${chains.join('\n      ')}`)
  }
  process.exit(1)
}
console.log(baseSha
  ? `This change adds no unexcepted high or critical production advisories (${installed.size} packages from ${scope}).`
  : `No unexcepted high or critical production advisories (${installed.size} packages from ${scope}).`)

/** The packages installed before this change, or undefined for a full audit. Fails if they can't be read. */
function basePackages() {
  if (!baseSha) return undefined
  const git = (...command) => spawnSync('git', command, { cwd: REPOSITORY_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  let lock = git('show', `${baseSha}:bun.lock`)
  if (lock.status !== 0) {
    // CI checks out one commit.
    git('fetch', '--no-tags', '--depth=1', 'origin', baseSha)
    lock = git('show', `${baseSha}:bun.lock`)
  }
  if (lock.status !== 0) {
    console.error(`Could not read bun.lock at ${baseSha}, so nothing was compared:\n${lock.stderr}`)
    process.exit(1)
  }
  const base = parseBunLock(lock.stdout)
  // A workspace this change adds had nothing installed before it.
  return productionPackages(base, roots.filter((dir) => base.workspaces[dir]))
}
