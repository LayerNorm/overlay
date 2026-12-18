import { createHash, randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { OverlayAppClient } from '@overlay/api-client'
import { CliError } from './stream'

type Account = OverlayAppClient['account']
type Session = Awaited<ReturnType<Account['exchangeNative']>>['session']
type Key = { service: string; name: string }
type Vault = {
  get(key: Key): Promise<string | null>
  set(key: Key & { value: string }): Promise<unknown>
  delete(key: Key): Promise<unknown>
}

function openBrowser(url: string) {
  const [program, ...args] =
    process.platform === 'darwin'
      ? ['open', url]
      : process.platform === 'win32'
        ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url]
        : ['xdg-open', url]
  return new Promise<void>((resolve, reject) => {
    execFile(program, args, (error) =>
      error ? reject(new CliError('Could not launch the system browser.')) : resolve(),
    )
  })
}

export async function browserLogin(origin: string, account: Account, open = openBrowser) {
  const verifier = randomBytes(48).toString('base64url')
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new CliError('Loopback listener unavailable.')
    const host = '127.0.0.1:' + address.port
    const state = 'cli_' + address.port + '_' + randomBytes(32).toString('base64url')
    const { authorizationUrl } = await account.authorizeNative({
      redirectUri: origin + '/auth/native/callback',
      state,
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
    })
    const url = new URL(authorizationUrl)
    if (
      url.origin !== 'https://api.workos.com' ||
      url.pathname !== '/user_management/authorize' ||
      url.username ||
      url.password ||
      url.searchParams.get('state') !== state
    )
      throw new CliError('Unexpected login destination.')
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const callback = new Promise<string>((resolve, reject) => {
        timer = setTimeout(() => reject(new CliError('Login timed out.')), 180000)
        server.on('request', (request, response) => {
          response.setHeader('Cache-Control', 'no-store')
          response.setHeader('Referrer-Policy', 'no-referrer')
          const params = new URLSearchParams(request.url?.slice('/callback?'.length))
          if (
            request.headers.host !== host ||
            request.method !== 'GET' ||
            !request.url?.startsWith('/callback?') ||
            params.get('state') !== state
          ) {
            response.writeHead(400).end('Invalid callback.')
            return
          }
          const code = params.get('code')
          response.end('Return to your terminal to check the sign-in result.')
          if (!code || params.has('error')) reject(new CliError('Sign-in did not finish.'))
          else resolve(code)
        })
      })
      const [code] = await Promise.all([callback, open(url.href)])
      return (await account.exchangeNative(code, verifier)).session
    } finally {
      clearTimeout(timer)
    }
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

export async function credentials(
  action: 'login' | 'logout' | 'load',
  origin: string,
  account: Account,
  vault = (globalThis as { Bun?: { secrets: Vault } }).Bun?.secrets,
  login = browserLogin,
  cookies?: { session?: string },
) {
  if (!vault) throw new CliError('Use the native binary for keychain login, or set OVERLAY_TOKEN.')
  const key = { service: 'works.overlay.cli', name: origin }
  if (action === 'logout') {
    await vault.delete(key)
    return
  }
  let session: Session
  if (action === 'login') session = await login(origin, account)
  else {
    const value = await vault.get(key)
    if (!value) throw new CliError('Run overlay login or supply OVERLAY_TOKEN.')
    const saved = JSON.parse(value)
    if (saved.validUntil > Date.now()) {
      if (cookies && saved.cookie) cookies.session = saved.cookie
      return saved.accessToken as string
    }
    session = (await account.refreshNative(saved.refreshToken, saved.userId)).session
    if (session.user.id !== saved.userId) throw new CliError('Session changed identity. Sign in again.')
  }
  if (!session?.accessToken || !session.refreshToken || !session.user?.id)
    throw new CliError('Incomplete server session.')
  // Only the server validates the token. Its expiry is a hint for the local refresh schedule.
  let validUntil = 0
  try {
    const claims = JSON.parse(Buffer.from(session.accessToken.split('.')[1], 'base64url').toString())
    if (typeof claims.exp === 'number') validUntil = claims.exp * 1000 - 60000
  } catch {
    /* Opaque tokens refresh on the next invocation. */
  }
  await vault.set({
    ...key,
    value: JSON.stringify({
      cookie: cookies?.session,
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      userId: session.user.id,
      validUntil,
    }),
  })
  return session.accessToken
}
