import type { HttpContext } from '../shared/http'

/** Extensions > Apps. The web app reads and edits apps live through Convex; this covers callers that use the API. */
export class AppsClient {
  constructor(private readonly http: HttpContext) {}

  deleteResponse(query: { appId: string }, init?: RequestInit) {
    return this.http.request(this.http.appendQuery('/api/v1/apps', query), { ...init, method: 'DELETE' })
  }
}
