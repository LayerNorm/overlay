import { execFile, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'

/**
 * Stops the Agent Host. Windows has no polite signal: ending only the host would leave the commands it started
 * running, so there the whole process tree goes.
 */
export function stopHostProcess(child: ChildProcess, signal: 'SIGTERM' | 'SIGKILL'): void {
  if (process.platform === 'win32' && child.pid && child.exitCode === null) {
    const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
    execFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => { child.kill() })
    return
  }
  child.kill(signal)
}
