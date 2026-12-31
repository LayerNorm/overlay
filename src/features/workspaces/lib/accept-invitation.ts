import type { WorkspaceInvitationAcceptResponse } from '@overlay/workspace-contracts'
import { fetchWithSessionRecovery } from '@/shared/auth/session-fetch'

/** Accepts an invitation to a workspace. Returns the id of the workspace joined. */
export async function acceptInvitation(invitationId: string): Promise<string> {
  const response = await fetchWithSessionRecovery(`/api/v1/workspace-invitations/${encodeURIComponent(invitationId)}/accept`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'idempotency-key': `accept-invitation:${invitationId}` },
  })
  const body = await response.json() as Partial<WorkspaceInvitationAcceptResponse> & { error?: string }
  if (!response.ok || !body.workspace?.id) throw new Error(body.error ?? 'Could not accept this invitation.')
  return body.workspace.id
}
