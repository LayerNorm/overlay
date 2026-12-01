import 'server-only'

import type { SandboxInstance, SandboxRuntime } from '@overlay/sandbox-runtime'
import type { Computer } from '@overlay/workspace-contracts'
import { logger } from '@/server/observability/logger'
import { runComputerDriverCommand } from './ComputerDesktopDriver'

type RuntimeFor = (provider: string) => SandboxRuntime

/**
 * Runs a read on a machine that is already running, or returns null. It never wakes a stopped machine: some
 * providers resume one for any command, so the provider must say it is running first. It also doesn't count as
 * activity, so checking on a job never keeps a machine up by itself.
 */
export async function peekComputer<T>(
  runtimeFor: RuntimeFor,
  computer: Computer,
  read: (instance: SandboxInstance) => Promise<T>,
): Promise<T | null> {
  if (!computer.providerRef || computer.status !== 'ready') return null
  const instance = await runtimeFor(computer.provider).reconnect(computer.providerRef, { resume: false })
  return await instance.status() === 'running' ? await read(instance) : null
}

/** Asks the running machine (never waking a stopped one) whether any terminal session is still running. */
export async function computerHasRunningTerminals(runtimeFor: RuntimeFor, computer: Computer): Promise<boolean> {
  if (!computer.providerRef) return false
  try {
    const instance = await runtimeFor(computer.provider).reconnect(computer.providerRef, { resume: false })
    const result = await runComputerDriverCommand(instance, 'terminal_list', {}, { requireDesktop: false }) as {
      sessions?: Array<{ running?: boolean }>
    }
    return (result.sessions ?? []).some((session) => session.running === true)
  } catch (error) {
    logger.warn('[computer] terminal session check failed; treating the computer as idle', {
      computerId: computer.id, error: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
    })
    return false
  }
}
