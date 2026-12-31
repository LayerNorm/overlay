import * as WebBrowser from 'expo-web-browser'
import { startMcpOAuth } from '../services/integrationsService'

const CALLBACK = 'overlay://auth/mcp-callback'

/** Signs in to a saved server in the browser. False when the person closed the page first; a refusal throws. */
export async function signInToMcpServer(mcpServerId: string): Promise<boolean> {
  const started = await startMcpOAuth({ mcpServerId })
  if (started.alreadyConnected) return true
  if (started.error || !started.redirectUrl) throw new Error(started.error || 'The server did not offer a sign-in page.')
  // surface:'desktop' makes the callback finish on overlay://auth/mcp-callback
  // after the confirmation page — ASWebAuthenticationSession captures it.
  const result = await WebBrowser.openAuthSessionAsync(started.redirectUrl, CALLBACK)
  if (result.type !== 'success') return false
  const answer = new URL(result.url).searchParams
  if (answer.get('status') === 'error') throw new Error(answer.get('reason') || 'The server refused the sign-in.')
  return true
}
