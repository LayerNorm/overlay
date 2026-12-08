import { createHash } from 'node:crypto'
import { access, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-expect-error -- plain ESM helper shared with the audit and SBOM scripts
import { installedManifest, productionPackages, readBunLock } from './bun-lock.mjs'

type PackageJson = {
  name?: string
  license?: string
}

type InstalledManifest = {
  license?: string | { type?: string }
  licenses?: Array<string | { type?: string }> | string
}

type LicenseException = {
  package: string
  licenses: string[]
  reason: string
}

type LicenseAllowlist = {
  runtimeLicenseExceptions: LicenseException[]
}

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
const firstPartyLicense = 'BUSL-1.1'

// BUSL 1.1 doesn't allow its terms to be changed. Overlay's own parameters sit above this line.
const licenseTermsSeparator = `\n${'-'.repeat(77)}\n\n`
const officialTermsSha256 = '497046531e9a15946864a2a3cd6ab11b0e71bac22f01016f11f1e325c6b4e06a'

// BUSL must be displayed on every copy, so each separate download carries its own.
const licenseCopies = [
  'apps/chrome/public/LICENSE',
  'apps/desktop/LICENSE',
  'deploy/installer/LICENSE',
  'packages/overlay-agent-bridge-protocol/LICENSE',
  'packages/overlay-agent-host/LICENSE',
]

const rootPackageJsonPath = 'package.json'

const requiredDocs = [
  'LICENSE',
  'COPYRIGHT.md',
  'NOTICE.md',
  'TRADEMARKS.md',
  'COMMERCIAL_LICENSE.md',
  'CLA.md',
  'PRIVATE_COMPONENTS.md',
  'docs/self-hosting/licensing/license.mdx',
  'docs/self-hosting/licensing/obligations.mdx',
]

const requiredDocSnippets = [
  'BUSL-1.1',
  'commercial license',
  'trademark',
  'self-host',
  'third-party',
  'submodule',
]

const allowedLicenseIds = new Set([
  '0BSD',
  'AFL-2.1',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-4.0',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MPL-2.0',
  'Python-2.0',
  'Unlicense',
  'WTFPL',
  'Zlib',
])

async function main() {
  const failures: string[] = []

  const firstPartyPackageJsonPaths = [rootPackageJsonPath, ...await listFirstPartyPackageJsonPaths()]
  for (const packagePath of firstPartyPackageJsonPaths) {
    await checkPackageLicense(packagePath, firstPartyLicense, failures)
  }

  await checkLicenseText(failures)
  await checkRequiredDocs(failures)
  await checkRuntimeDependencyLicenses(failures)

  if (failures.length > 0) {
    console.error('FAIL license:check')
    for (const failure of failures) console.error(`  - ${failure}`)
    process.exit(1)
  }

  console.log(
    `OK license:check: ${firstPartyPackageJsonPaths.length} ${firstPartyLicense} first-party manifests, ` +
      'license text and copies, required docs, and runtime dependency licenses verified.',
  )
}

async function listFirstPartyPackageJsonPaths(): Promise<string[]> {
  const packageJsonPaths: string[] = []

  for (const parent of ['apps', 'packages']) {
    const workspaceDirs = await readdir(path.join(root, parent), { withFileTypes: true })
    for (const entry of workspaceDirs) {
      if (!entry.isDirectory()) continue
      const packageJsonPath = `${parent}/${entry.name}/package.json`
      if (await fileExists(packageJsonPath)) packageJsonPaths.push(packageJsonPath)
    }
  }

  return packageJsonPaths.sort()
}

async function checkPackageLicense(packagePath: string, expectedLicense: string, failures: string[]) {
  const packageJson = await readJson<PackageJson>(packagePath)
  if (packageJson.license !== expectedLicense) {
    failures.push(
      `${packagePath} (${packageJson.name ?? 'unnamed package'}) must declare license ${expectedLicense}; found ${packageJson.license ?? 'missing'}`,
    )
  }
}

async function checkLicenseText(failures: string[]) {
  const license = await readFile(path.join(root, 'LICENSE'), 'utf8')
  const separatorIndex = license.indexOf(licenseTermsSeparator)
  const terms = separatorIndex < 0 ? '' : license.slice(separatorIndex + licenseTermsSeparator.length)
  if (createHash('sha256').update(terms).digest('hex') !== officialTermsSha256) {
    failures.push('LICENSE must contain the official BUSL 1.1 terms, unchanged, below the parameters')
  }

  for (const copyPath of licenseCopies) {
    const copy = await readFile(path.join(root, copyPath), 'utf8').catch(() => null)
    if (copy !== license) failures.push(`${copyPath} must match the root LICENSE`)
  }
}

async function checkRequiredDocs(failures: string[]) {
  const docs: string[] = []
  for (const docPath of requiredDocs) {
    const absolutePath = path.join(root, docPath)
    try {
      await access(absolutePath)
      docs.push(await readFile(absolutePath, 'utf8'))
    } catch {
      failures.push(`${docPath} is required for the BUSL and commercial licensing policy`)
    }
  }

  const combinedDocs = docs.join('\n').toLowerCase()
  for (const snippet of requiredDocSnippets) {
    if (!combinedDocs.includes(snippet.toLowerCase())) {
      failures.push(`licensing docs must mention "${snippet}"`)
    }
  }
}

async function checkRuntimeDependencyLicenses(failures: string[]) {
  // Web production dependencies: the root, the admin console and the workspace
  // packages they use. Desktop runs its own check for what it ships.
  const installed = productionPackages(readBunLock(root), ['', 'apps/admin']) as Map<
    string,
    { name: string; version: string; optional: boolean }
  >
  const allowlist = await readJson<LicenseAllowlist>('scripts/ci/license-allowlist.json')
  const usedExceptions = new Set<LicenseException>()
  let audited = 0

  for (const [id, { name: packageName, version, optional }] of installed) {
    const manifest = installedManifest(packageName, version, root) as InstalledManifest | undefined
    if (!manifest) {
      // Optional per-platform binaries for other systems are not installed here.
      if (optional) continue
      failures.push(`${id} is a runtime dependency but is not installed; run bun install`)
      continue
    }
    audited += 1
    const license = stringifyLicense(manifest.license ?? manifest.licenses)
    if (isAcceptableLicenseExpression(license)) continue

    const exception = findLicenseException(packageName, license, allowlist.runtimeLicenseExceptions)
    if (exception) {
      usedExceptions.add(exception)
      continue
    }

    failures.push(`${id} declares risky or unknown license "${license}" without an allowlist entry`)
  }

  for (const exception of allowlist.runtimeLicenseExceptions) {
    if (!usedExceptions.has(exception)) {
      failures.push(`unused license allowlist entry for ${exception.package}`)
    }
    if (!exception.reason.trim()) {
      failures.push(`license allowlist entry for ${exception.package} must include a reason`)
    }
  }

  if (audited === 0) failures.push('bun.lock did not contain any runtime dependencies to audit')
}

function stringifyLicense(license: InstalledManifest['license'] | InstalledManifest['licenses']): string {
  if (!license) return 'MISSING'
  if (typeof license === 'string') return license
  if (!Array.isArray(license)) return license.type || 'MISSING'
  return license
    .map((entry) => (typeof entry === 'string' ? entry : entry.type))
    .filter((entry): entry is string => Boolean(entry))
    .join(' OR ') || 'MISSING'
}

function isAcceptableLicenseExpression(licenseExpression: string): boolean {
  const expression = stripOuterParens(licenseExpression.trim())
  if (!expression || expression === 'MISSING') return false

  const orParts = expression.split(/\s+OR\s+/i).map((part) => stripOuterParens(part.trim()))
  if (orParts.length > 1) {
    return orParts.some((part) => isAcceptableLicenseExpression(part))
  }

  const andParts = expression.split(/\s+AND\s+/i).map((part) => stripOuterParens(part.trim()))
  if (andParts.length > 1) {
    return andParts.every((part) => isAcceptableLicenseExpression(part))
  }

  return allowedLicenseIds.has(expression)
}

function stripOuterParens(value: string): string {
  let current = value.trim()
  while (current.startsWith('(') && current.endsWith(')')) {
    current = current.slice(1, -1).trim()
  }
  return current
}

function findLicenseException(
  packageName: string,
  license: string,
  exceptions: LicenseException[],
): LicenseException | undefined {
  return exceptions.find((exception) => {
    return matchesPackagePattern(packageName, exception.package) && exception.licenses.includes(license)
  })
}

function matchesPackagePattern(packageName: string, pattern: string): boolean {
  const regex = new RegExp(`^${pattern.split('*').map(escapeRegex).join('.*')}$`)
  return regex.test(packageName)
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function readJson<T>(relativePath: string): Promise<T> {
  return JSON.parse(await readFile(path.join(root, relativePath), 'utf8')) as T
}

async function fileExists(relativePath: string): Promise<boolean> {
  try {
    await access(path.join(root, relativePath))
    return true
  } catch {
    return false
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
