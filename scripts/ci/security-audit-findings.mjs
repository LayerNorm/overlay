/** Decides what the production audit reports. No network, files or Bun APIs, so it can be tested under Node. */

const BLOCKING = new Set(['high', 'critical'])

/** Which installed packages each high or critical advisory affects: Map<"name advisory", Set<"name@version">>. */
function affectedPackages(report, installed, satisfies) {
  const affected = new Map()
  for (const [id, { name, version }] of installed) {
    for (const advisory of report[name] ?? []) {
      if (!BLOCKING.has(advisory.severity) || !satisfies(version, advisory.vulnerable_versions)) continue
      const key = `${name} ${advisory.url.split('/').pop()}`
      if (!affected.has(key)) affected.set(key, new Set())
      affected.get(key).add(id)
    }
  }
  return affected
}

/**
 * Sorts every high or critical advisory into:
 * - `failures`: not covered by a valid exception. With `base` (the packages installed before this change), only ones
 *   the change adds.
 * - `existing`: the base already has the problem, so this change is not blocked. The daily audit of main fails for it.
 * - `allowed`: covered by a valid exception.
 *
 * Replacing one affected version with another adds nothing. An extra affected version does, and so does replacing one
 * with a valid exception, because the exception was reviewed only for that version.
 */
export function auditFindings({ report, installed, base, exceptions, today, satisfies }) {
  const findings = { failures: [], existing: [], allowed: [] }
  const before = base ? affectedPackages(report, base, satisfies) : new Map()
  for (const [key, ids] of affectedPackages(report, installed, satisfies)) {
    const advisory = key.split(' ')[1]
    const earlier = before.get(key) ?? new Set()
    const added = [...ids].filter((id) => !earlier.has(id))
    const exceptionFor = (id) => exceptions.find((entry) => entry.package === id && entry.advisories.includes(advisory))
    const removed = [...earlier].filter((id) => !ids.has(id) && !(exceptionFor(id)?.expires >= today))
    for (const id of ids) {
      const exception = exceptionFor(id)
      const finding = { id, advisory, chains: installed.get(id).chains, expired: exception?.expires }
      if (exception && exception.expires >= today) findings.allowed.push(finding)
      // Without a base, nothing was there earlier, so everything else is a failure.
      else if (earlier.has(id) || added.length <= removed.length) findings.existing.push(finding)
      else findings.failures.push(finding)
    }
  }
  return findings
}

/** The commit to compare with, or null for a full audit. Throws on anything else, so a mistake can't skip checks. */
export function auditBase(value) {
  const sha = (value ?? '').trim()
  if (sha === '' || /^0{40}$/.test(sha)) return null
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('AUDIT_BASE_SHA must be a full commit SHA.')
  return sha
}
