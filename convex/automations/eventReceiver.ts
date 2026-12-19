import { httpAction } from '../_generated/server'
import { internal } from '../_generated/api'

const encoder = new TextEncoder()
const maxBytes = 2 * 1024 * 1024
const identifier = /^[a-zA-Z0-9_-]{1,256}$/

async function verifiedBody(request: Request, secret: string) {
  const id = request.headers.get('webhook-id')
  const time = request.headers.get('webhook-timestamp')
  const signature = request.headers.get('webhook-signature')?.replace(/^v\d+,/, '')
  if (!id || !identifier.test(id) || !time || !/^\d{10}$/.test(time)
    || Math.abs(Date.now() / 1000 - Number(time)) > 300 || !signature || !request.body) return null
  if (Number(request.headers.get('content-length')) > maxBytes) return null
  const reader = request.body.getReader()
  const bytes = new Uint8Array(maxBytes)
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (length + value.length > maxBytes) return null
    bytes.set(value, length)
    length += value.length
  }
  const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length))
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const mac = Uint8Array.from(atob(signature), char => char.charCodeAt(0))
  if (!await crypto.subtle.verify('HMAC', key, mac, encoder.encode(`${id}.${time}.${body}`))) return null
  return JSON.parse(body)
}

export async function receiveComposio(request: Request, secret: string | undefined,
  enqueue: (event: { triggerId: string; connectionId: string; ownerId: string; messageId: string; threadId: string; sender: string; subject: string }) => Promise<unknown>) {
  if (!secret) return new Response(null, { status: 503 })
  const payload = await verifiedBody(request, secret).catch(() => null)
  if (!payload) return new Response(null, { status: 401 })
  const meta = payload.metadata
  if (payload.type !== 'composio.trigger.message' || meta?.trigger_slug !== 'GMAIL_NEW_GMAIL_MESSAGE')
    return new Response(null, { status: 204 })
  const event = {
    triggerId: meta.trigger_id, connectionId: meta.connected_account_id, ownerId: meta.user_id,
    messageId: payload.data?.id ?? payload.data?.message_id, threadId: payload.data?.thread_id,
  }
  if (!Object.values(event).every(value => typeof value === 'string' && identifier.test(value)))
    return new Response(null, { status: 400 })
  // Sender and subject only pick which waiting tasks start; they are shown to the owner, never followed.
  const text = (value: unknown) => typeof value === 'string' ? value.slice(0, 300) : ''
  await enqueue({ ...event, sender: text(payload.data?.sender), subject: text(payload.data?.subject) })
  return new Response(null, { status: 204 })
}

export const composio = httpAction((ctx, request) => receiveComposio(request,
  process.env.COMPOSIO_WEBHOOK_SECRET, event => ctx.runMutation(internal.automations.events.enqueue, event)))
