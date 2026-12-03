import { connection } from 'next/server'
import { AuthCallbackClient } from './AuthCallbackClient'

/**
 * Hands a sign-in code to the native app. Rendered per request: a static prerender would ship every script inline
 * without the request's CSP nonce, so the page would never hydrate and the deep link would never open.
 */
export default async function AuthCallbackPage() {
  await connection()
  return <AuthCallbackClient />
}
