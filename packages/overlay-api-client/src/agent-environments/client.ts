import type {
  AgentEnvironment,
  AgentFilesystemGrant,
} from '@overlay/workspace-contracts'
import type { HttpContext } from '../shared/http'

const WORKSPACE_HEADER = 'x-overlay-workspace-id'

export type AgentEnvironmentResource = Omit<AgentEnvironment, 'publicKey'> & {
  verificationPhrase?: string
  enrollmentExpiresAt?: number
}

function workspaceInit(workspaceId: string, init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers)
  headers.set(WORKSPACE_HEADER, workspaceId)
  return { ...init, headers }
}

export class AgentEnvironmentsClient {
  constructor(private readonly http: HttpContext) {}

  list(workspaceId: string, init?: RequestInit) {
    return this.http.json<{ environments: AgentEnvironmentResource[] }>(
      '/api/v1/agent-environments', workspaceInit(workspaceId, init),
    )
  }

  createEnrollment(workspaceId: string, init?: RequestInit, kind?: 'browser') {
    return this.http.json<{ enrollmentSessionId: string; code: string; command: string; expiresAt: number }>(
      '/api/v1/agent-environments/enrollment-sessions',
      this.http.jsonRequest(kind ? { kind } : {}, { ...workspaceInit(workspaceId, init), method: 'POST' }),
    )
  }

  approve(workspaceId: string, environmentId: string, filesystemGrant: AgentFilesystemGrant, init?: RequestInit) {
    return this.http.json<{ environment: AgentEnvironmentResource }>(
      `/api/v1/agent-environments/${encodeURIComponent(environmentId)}/approve`,
      this.http.jsonRequest({ filesystemGrant }, { ...workspaceInit(workspaceId, init), method: 'POST' }),
    )
  }

  updateRoots(workspaceId: string, environmentId: string, filesystemGrant: AgentFilesystemGrant, init?: RequestInit) {
    return this.http.json<{ environment: AgentEnvironmentResource }>(
      `/api/v1/agent-environments/${encodeURIComponent(environmentId)}/roots`,
      this.http.jsonRequest({ filesystemGrant }, { ...workspaceInit(workspaceId, init), method: 'PATCH' }),
    )
  }

  /**
   * Mirrors a synced thread's folder on the person's own Mac into Overlay Files: the first time (no `folderId`) it
   * copies the folder, after that only what changed since `manifest`.
   */
  mirrorToFiles(workspaceId: string, environmentId: string, body: {
    path: string
    folderId: string | null
    manifest: Record<string, { sha256: string; fileId: string }>
  }, init?: RequestInit) {
    return this.http.json<{ folderId: string; copied: number; removed: number; skipped: string[]; manifest: Record<string, { sha256: string; fileId: string }> }>(
      `/api/v1/agent-environments/${encodeURIComponent(environmentId)}/mirror-to-files`,
      this.http.jsonRequest(body, { ...workspaceInit(workspaceId, init), method: 'POST' }),
    )
  }

  /**
   * Moving a cloud thread to the person's own Mac: copies its Files folder into `~/Overlay Files/<name>` there. The
   * manifest lets Sync update the same Overlay files.
   */
  copyFromFiles(workspaceId: string, environmentId: string, body: { folderId: string }, init?: RequestInit) {
    return this.http.json<{ path: string; folderId: string; name: string; copied: number; skipped: string[]; manifest: Record<string, { sha256: string; fileId: string }> }>(
      `/api/v1/agent-environments/${encodeURIComponent(environmentId)}/copy-from-files`,
      this.http.jsonRequest(body, { ...workspaceInit(workspaceId, init), method: 'POST' }),
    )
  }

  revoke(workspaceId: string, environmentId: string, init?: RequestInit) {
    return this.http.json<{ revoked: true; environmentId: string }>(
      `/api/v1/agent-environments/${encodeURIComponent(environmentId)}/revoke`,
      workspaceInit(workspaceId, { ...init, method: 'POST' }),
    )
  }

}
