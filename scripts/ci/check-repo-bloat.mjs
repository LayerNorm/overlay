// Blocks build caches and HTML files over 1 MB in every new commit. A file that one commit adds and a later commit
// deletes stays in git history, so checking only the final files would miss it.
//   node scripts/ci/check-repo-bloat.mjs <base-sha> <head-sha>
//   node scripts/ci/check-repo-bloat.mjs            (checks every file at HEAD)
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export const MAX_HTML_BYTES = 1_000_000
const BUILD_CACHE = /(^|\/)\.(?:next|turbo)[^/]*\//
const MAX_REPORTED = 20

export function findBloat({ base, head = 'HEAD', cwd = process.cwd() } = {}) {
  // Git failures throw, so missing history fails the check instead of passing it.
  const git = (...args) => execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const names = (text) => text.split('\0').filter(Boolean)
  const headCommit = git('rev-parse', '--verify', '--end-of-options', `${head}^{commit}`).trim()
  let changes
  if (base) {
    const baseCommit = git('rev-parse', '--verify', '--end-of-options', `${base}^{commit}`).trim()
    const commits = git('rev-list', '--reverse', headCommit, `^${baseCommit}`).split('\n').filter(Boolean)
    // -c lists a merge's own changes, not files it only brings in from another branch.
    changes = commits.map((commit) => [commit, names(git(
      'diff-tree', '--root', '-c', '-r', '-z', '--no-commit-id', '--name-only', '--no-renames', commit,
    ))])
  } else {
    changes = [[headCommit, names(git('ls-tree', '-r', '-z', '--name-only', headCommit))]]
  }

  const problems = []
  for (const [commit, paths] of changes) {
    for (const path of paths) {
      const cache = BUILD_CACHE.test(path)
      if (!cache && !/\.html?$/i.test(path)) continue
      // Empty when this commit deleted the file.
      const [entry] = names(git('ls-tree', '-z', commit, '--', path))
      if (!entry) continue
      if (cache) {
        problems.push({ commit, path, reason: 'build cache' })
        continue
      }
      const [, type, oid] = entry.split('\t')[0].split(' ')
      if (type !== 'blob') continue
      const bytes = Number(git('cat-file', '-s', oid))
      if (bytes > MAX_HTML_BYTES) problems.push({ commit, path, reason: `HTML, ${(bytes / 1e6).toFixed(1)} MB` })
    }
  }
  return problems
}

function main() {
  const [base, head] = process.argv.slice(2)
  if (base && !head) throw new Error('Pass both a base and a head commit, or neither.')
  // GitHub sends an all-zero base for a new branch. Check its files instead.
  const problems = findBloat({ base: /^0+$/.test(base ?? '') ? undefined : base, head })
  if (problems.length === 0) {
    console.log('OK no build caches or HTML files over 1 MB')
    return
  }
  console.error('Build caches and HTML files over 1 MB must not be committed:')
  for (const { commit, path, reason } of problems.slice(0, MAX_REPORTED)) {
    console.error(`  ${commit.slice(0, 9)} ${JSON.stringify(path)} (${reason})`)
  }
  if (problems.length > MAX_REPORTED) console.error(`  ...and ${problems.length - MAX_REPORTED} more`)
  console.error('Deleting them in a later commit does not remove them from history. Move the work to a new branch without')
  console.error('those commits. If a build cache was pushed, treat any secrets in it as exposed and replace them.')
  process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
