import type {
  AccountEntitlements,
  DesktopLinkRequest,
  DesktopLinkResponse,
} from '@overlay/app-core'
import type { HttpContext } from '../shared/http'

type NativeSessionResponse = {
  session: { accessToken: string; refreshToken: string; user: { id: string } }
}

export class AccountClient {
  constructor(private readonly http: HttpContext) {}

  session() {
    return this.http.json<{ authenticated: boolean; user?: { id: string } }>('/api/auth/session')
  }

  authorizeNative(body: { redirectUri: string; codeChallenge: string; state: string }) {
    return this.http.json<{ authorizationUrl: string }>('/api/auth/native/authorize',
      this.http.jsonRequest(body, { method: 'POST' }))
  }

  exchangeNative(code: string, codeVerifier: string) {
    return this.http.json<NativeSessionResponse>('/api/auth/native/exchange',
      this.http.jsonRequest({ code, codeVerifier }, { method: 'POST' }))
  }

  refreshNative(refreshToken: string, userId: string) {
    return this.http.json<NativeSessionResponse>('/api/auth/native/refresh',
      this.http.jsonRequest({ refreshToken, userId }, { method: 'POST' }))
  }

  signInResponse(email: string, password: string, init?: RequestInit) {
    return this.http.request('/api/auth/sign-in',
      this.http.jsonRequest({ email, password }, { ...init, method: 'POST' }))
  }

  entitlements(init?: RequestInit) {
    return this.http.json<AccountEntitlements>('/api/entitlements', init)
  }

  entitlementsResponse(init?: RequestInit) {
    return this.http.request('/api/entitlements', init)
  }

  desktopLink(body: DesktopLinkRequest, init?: RequestInit) {
    return this.http.json<DesktopLinkResponse>(
      '/api/auth/desktop-link',
      this.http.jsonRequest(body, { ...init, method: 'POST' }),
    )
  }

  desktopLinkResponse(body: DesktopLinkRequest, init?: RequestInit) {
    return this.http.request('/api/auth/desktop-link', this.http.jsonRequest(body, { ...init, method: 'POST' }))
  }

  deleteResponse(body: Record<string, unknown> = {}, init?: RequestInit) {
    return this.http.request('/api/account/delete', this.http.jsonRequest(body, { ...init, method: 'POST' }))
  }
}
