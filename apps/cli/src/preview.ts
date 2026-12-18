import { readFile } from 'node:fs/promises'
import { PREVIEW_ORIGIN_PATTERN } from '../../../src/shared/web/preview-origin'
import { CliError } from './stream'

// Vercel deployment access is separate from the user's Overlay session.
export async function previewTransport(origin: string, path?: string, send = fetch): Promise<typeof fetch> {
  if (!path) return send
  if (!PREVIEW_ORIGIN_PATTERN.test(origin)) throw new CliError('Preview access requires a canonical PR origin.')
  let jwt: string
  try {
    const record = JSON.parse(await readFile(path, 'utf8'))
    if (record.origin !== origin || typeof record.jwt !== 'string' || !/^[a-zA-Z0-9_.-]+$/.test(record.jwt))
      throw new Error()
    jwt = record.jwt
  } catch {
    throw new CliError('Invalid preview access file for this origin.')
  }
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.origin !== origin || !url.pathname.startsWith('/api/')) throw new CliError('Unexpected preview destination.')
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    headers.set('cookie', [headers.get('cookie'), '_vercel_jwt=' + jwt].filter(Boolean).join('; '))
    return send(input, { ...init, headers, redirect: 'error' })
  }
}
