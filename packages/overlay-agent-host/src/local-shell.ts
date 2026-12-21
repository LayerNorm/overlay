import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * How this computer runs an agent's command. macOS and Linux use the person's login shell, so commands see the same
 * PATH (Homebrew, nvm, …) as their terminal. Windows uses the Windows PowerShell that every install has.
 */
export type ShellCommand = { command: string; args: string[]; environment: NodeJS.ProcessEnv }

const SCRIPT_VARIABLE = 'OVERLAY_COMMAND_FILE'

/**
 * Reads the command from a file instead of the command line, which has a length limit and its own quoting. It runs as
 * a script block, not a script file, so a computer's script execution policy doesn't apply to it.
 */
const WINDOWS_LOADER = [
  `$overlayFile = $env:${SCRIPT_VARIABLE}`,
  '$overlayText = [IO.File]::ReadAllText($overlayFile)',
  'Remove-Item -LiteralPath $overlayFile -Force -ErrorAction SilentlyContinue',
  `Remove-Item Env:${SCRIPT_VARIABLE}`,
  '. ([ScriptBlock]::Create($overlayText))',
].join('; ')

/** Windows PowerShell writes UTF-16 with `>` and reads files without a byte order mark in an old code page. */
const WINDOWS_FILE_ENCODING = ['Out-File', 'Set-Content', 'Add-Content', 'Get-Content', 'Export-Csv']
  .map((name) => `$PSDefaultParameterValues['${name}:Encoding'] = 'utf8'`)

/** UTF-8 both ways and in files, no progress bars in the output, and the exit code of the last command. */
export function windowsScript(command: string): string {
  return [
    'try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch {}',
    '$OutputEncoding = New-Object System.Text.UTF8Encoding $false',
    "$ProgressPreference = 'SilentlyContinue'",
    ...WINDOWS_FILE_ENCODING,
    command,
    'if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }',
  ].join('\n')
}

export function windowsPowerShell(environment: NodeJS.ProcessEnv = process.env): string {
  return join(environment.SystemRoot ?? environment.SYSTEMROOT ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

export function posixShell(): string {
  const shell = process.env.SHELL
  return shell && /^\/[\w/.-]+$/.test(shell) ? shell : process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh'
}

export async function shellCommand(command: string, environment: NodeJS.ProcessEnv): Promise<ShellCommand> {
  if (process.platform !== 'win32') return { command: posixShell(), args: ['-l', '-c', command], environment }
  // Started from PowerShell 7, this names that version's modules, which hide this one's own commands. Without it
  // Windows PowerShell uses the person's normal module folders.
  const inherited = Object.fromEntries(Object.entries(environment).filter(([name]) => name.toLowerCase() !== 'psmodulepath')) as NodeJS.ProcessEnv
  const file = join(tmpdir(), `overlay-command-${randomUUID()}.txt`)
  await writeFile(file, windowsScript(command), { mode: 0o600 })
  return {
    command: windowsPowerShell(),
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_LOADER],
    environment: { ...inherited, [SCRIPT_VARIABLE]: file },
  }
}

/** Ends a process and everything it started. Windows has no process groups to signal. */
export async function stopWindowsTree(pid: number): Promise<void> {
  const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
  await new Promise<void>((resolve) => {
    execFile(taskkill, ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 }, () => resolve())
  })
}

/** What agents are told, so they write commands this computer's shell understands. */
export function shellGuidance(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? 'Commands run in Windows PowerShell 5.1, not bash or cmd. Join commands with `;` or new lines, because `&&` and `||` don’t work there, and quote paths that have spaces. Files written by PowerShell start with a byte order mark, so write code and JSON with computer_write_file.'
    : ''
}
