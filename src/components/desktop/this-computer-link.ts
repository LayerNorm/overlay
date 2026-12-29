import type { LocalComputerStatus } from '@overlay/desktop-bridge'
import type { AgentEnvironmentResource } from '@overlay/api-client'
import { computerKey } from '@/shared/agents/your-computers'

/**
 * The desktop app holds one connection, to one workspace. Someone who uses two, or signed in to another account since,
 * would see this computer offline in the workspace on screen with no way to know why. So the app moves the connection
 * to that workspace by itself, but only where the person already connected this computer and it is still on.
 * `ThisComputerLink` checks that they are really there and that nothing is using the connection.
 */
export function shouldMoveConnection({ status, platform, userId, environments }: {
  status: Pick<LocalComputerStatus, 'environmentId' | 'hostState' | 'keepAvailable' | 'computerName' | 'workFolder'>
  platform: string
  userId: string
  /** Every row of the workspace on screen, removed ones too. */
  environments: readonly AgentEnvironmentResource[]
}): boolean {
  if (!status.environmentId) return false
  // Its owner stopped it in Settings → Desktop. Signing out also clears `keepAvailable`, but the host then starts again
  // with the next sign-in, so the setting alone doesn't mean it is off.
  if (!status.keepAvailable && status.hostState === 'idle') return false
  // Connected here, or removed here: only the person connects a removed computer again.
  if (environments.some(({ id }) => id === status.environmentId)) return false
  const key = computerKey({ name: status.computerName, platform, filesystemGrant: { mode: 'selected_roots', roots: [status.workFolder] } })
  const known = environments.filter((row) => row.kind === 'local' && row.approvedByUserId === userId && row.status !== 'pending'
    && row.status !== 'revoked' && row.revokedAt === undefined && computerKey(row) === key)
  return known.length > 0 && known.every((row) => row.pausedAt === undefined)
}

/** Hashes of local thread ids, which Chrome on the same computer can make too (`agents/computers:matchBrowser`). */
export async function threadMarks(userId: string, threadIds: readonly string[]): Promise<string[]> {
  return await Promise.all(threadIds.map(async (id) => {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`overlay-thread:${userId}:${id}`))
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }))
}
