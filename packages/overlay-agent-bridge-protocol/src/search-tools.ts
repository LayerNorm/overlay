/**
 * ripgrep (`rg`) and fd for agent commands, so fast search works on every computer, with or without Homebrew. Both are
 * the projects' own release builds, pinned by the SHA-256 of the archive: ripgrep's published checksums, and for fd
 * (which publishes none) the digests GitHub reports for its release assets. Linux uses the static musl builds.
 *
 * The Agent Host downloads and checks them once per state folder (`search-tools.ts` in the host); a cloud Computer
 * does the same in its home folder on its first command (`cloudAgentCommand`). Both add the folder to the end of PATH,
 * so a person's own `rg` or `fd` still wins.
 */

export const SEARCH_TOOL_VERSIONS = { rg: '16.0.0', fd: '10.5.2' } as const
export type SearchToolName = keyof typeof SEARCH_TOOL_VERSIONS
export type SearchToolTarget = 'darwin-arm64' | 'darwin-x64' | 'linux-arm64' | 'linux-x64' | 'win32-x64'

export type SearchToolArchive = {
  tool: SearchToolName
  url: string
  sha256: string
  /** The folder inside the archive that holds the binary and its licenses. */
  folder: string
  /** The program's file name in the archive. */
  binary: string
  licenses: readonly string[]
}

/** Changes whenever a version does, so an updated pin never reuses an older install. */
export const SEARCH_TOOLS_FOLDER = `search-tools-rg-${SEARCH_TOOL_VERSIONS.rg}-fd-${SEARCH_TOOL_VERSIONS.fd}`

/** Set for every agent command, the variable `@vercel/detect-agent` checks first, so programs know an agent runs them. */
export const AGENT_COMMAND_ENVIRONMENT = { AI_AGENT: 'overlay' } as const

const RG_LICENSES = ['COPYING', 'LICENSE-MIT', 'UNLICENSE'] as const
const FD_LICENSES = ['LICENSE-APACHE', 'LICENSE-MIT'] as const

const TRIPLES: Record<SearchToolTarget, string> = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'linux-arm64': 'aarch64-unknown-linux-musl',
  'linux-x64': 'x86_64-unknown-linux-musl',
  'win32-x64': 'x86_64-pc-windows-msvc',
}

const RG_SHA256: Record<SearchToolTarget, string> = {
  'darwin-arm64': '5a145656d5067144001bfce6648767fd3254599aa736f1ffdb7fb907760b8ca1',
  'darwin-x64': 'aa9183b0e0bfac03c5818895ad18b75001c402d230063898abfe5a58cd413caa',
  'linux-arm64': '374f1886be881e8e8683d7107278f7af1b6017fda75eb97de71f5783f42b0110',
  'linux-x64': '54268ab4643c00a290a29b0086066d64b3f56236dd805ec64629a86f9bd29fd0',
  'win32-x64': 'f418ae83e63046a94a7b5f3a44bf3a169f66e689164856ecee02547131c73931',
}

const FD_SHA256: Record<SearchToolTarget, string> = {
  'darwin-arm64': '81bf98a16d3d7230e4a9123fcede243d71ea31a577113476ed43f1cdf4773162',
  'darwin-x64': '0f02e6000a8c896cd254cf4dccc7da1e604e77a32c6783609eed5e4cb07785e3',
  'linux-arm64': '63ea52cb31586e6d98efa2f06d73d542f16c7d0c4af0f07b579aaf9714cf907a',
  'linux-x64': '7e2d07fa2b8807642aaec67b7e2972a9fbe4db26fcb340a7372392db42b26694',
  'win32-x64': '7edac75ef96b7e9a01ebb251a21ee86ea365a09adcfb865f1ec3346a906153b6',
}

export function searchToolArchives(target: SearchToolTarget): SearchToolArchive[] {
  const triple = TRIPLES[target]
  const rg = `ripgrep-${SEARCH_TOOL_VERSIONS.rg}-${triple}`
  const fd = `fd-v${SEARCH_TOOL_VERSIONS.fd}-${triple}`
  const [suffix, format] = target === 'win32-x64' ? ['.exe', 'zip'] : ['', 'tar.gz']
  return [
    {
      tool: 'rg', binary: `rg${suffix}`, folder: rg, licenses: RG_LICENSES, sha256: RG_SHA256[target],
      url: `https://github.com/BurntSushi/ripgrep/releases/download/${SEARCH_TOOL_VERSIONS.rg}/${rg}.${format}`,
    },
    {
      tool: 'fd', binary: `fd${suffix}`, folder: fd, licenses: FD_LICENSES, sha256: FD_SHA256[target],
      url: `https://github.com/sharkdp/fd/releases/download/v${SEARCH_TOOL_VERSIONS.fd}/${fd}.${format}`,
    },
  ]
}

/** Node's `process.platform` and `process.arch`, or null where no build is pinned (32-bit, Windows on Arm). */
export function searchToolTarget(platform: string, arch: string): SearchToolTarget | null {
  if (platform === 'win32') return arch === 'x64' ? 'win32-x64' : null
  const os = platform === 'darwin' ? 'darwin' : platform === 'linux' ? 'linux' : null
  const cpu = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'x64' : null
  return os && cpu ? `${os}-${cpu}` : null
}

/** Quotes a value for POSIX sh. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * Every step joins with `&&`, so a failed download or checksum stops before anything is extracted. `set -e` can't do
 * this: the subshell runs under `|| true`, which turns it off.
 */
function cloudInstallBranch(target: SearchToolTarget): string {
  return searchToolArchives(target).map(archive => [
    `__ov_get ${shellQuote(archive.url)} "$__ov_t/${archive.tool}.tgz"`,
    `echo ${shellQuote(`${archive.sha256}  `)}"$__ov_t/${archive.tool}.tgz" | sha256sum -c - >/dev/null`,
    `tar -xzf "$__ov_t/${archive.tool}.tgz" -C "$__ov_t"`,
    `mkdir -p "$__ov_d/licenses/${archive.tool}"`,
    ...archive.licenses.map(license => `cp "$__ov_t/${archive.folder}/${license}" "$__ov_d/licenses/${archive.tool}/"`),
    `cp "$__ov_t/${archive.folder}/${archive.tool}" "$__ov_d/.${archive.tool}.$$"`,
    `chmod 755 "$__ov_d/.${archive.tool}.$$"`,
    `mv -f "$__ov_d/.${archive.tool}.$$" "$__ov_d/${archive.tool}"`,
  ].join(' && ')).join(' && ')
}

/**
 * What a cloud Computer runs before an agent's command (POSIX sh, Linux). It costs one `test` once the tools are
 * installed. The first time it downloads them (about 4 MB), checks each archive's SHA-256 and installs them; any
 * failure is silent and the agent's command runs anyway, just without them. It then adds the folder to the end of PATH
 * and sets `AI_AGENT`.
 */
export function cloudAgentPrelude(): string {
  return [
    `__ov_d="$HOME/.local/share/overlay/${SEARCH_TOOLS_FOLDER}"`,
    'if [ ! -x "$__ov_d/rg" ] || [ ! -x "$__ov_d/fd" ]; then (',
    '  __ov_get() { if command -v curl >/dev/null 2>&1; then curl -fsSL --max-time 60 -o "$2" "$1"; else wget -q -T 60 -O "$2" "$1"; fi; }',
    '  __ov_t=$(mktemp -d); trap \'rm -rf "$__ov_t"\' EXIT; mkdir -p "$__ov_d"',
    '  case "$(uname -m)" in',
    `    x86_64|amd64) ${cloudInstallBranch('linux-x64')};;`,
    `    aarch64|arm64) ${cloudInstallBranch('linux-arm64')};;`,
    '  esac',
    ') >/dev/null 2>&1 || true; fi',
    'case ":$PATH:" in *":$__ov_d:"*) ;; *) PATH="$PATH:$__ov_d";; esac',
    `${Object.entries(AGENT_COMMAND_ENVIRONMENT).map(([key, value]) => `${key}=${shellQuote(value)}`).join(' ')}; export PATH ${Object.keys(AGENT_COMMAND_ENVIRONMENT).join(' ')}`,
    'unset __ov_d',
  ].join('\n')
}

/** An agent's command on a cloud Computer: the prelude, then the command on its own line, unchanged. */
export function cloudAgentCommand(command: string): string {
  return `${cloudAgentPrelude()}\n${command}`
}
