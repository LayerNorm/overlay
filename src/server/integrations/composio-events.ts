import 'server-only'
import { z } from 'zod'
import { getServerProviderKey } from '@/server/ai/provider-keys'

export const INCOMING_GMAIL = 'GMAIL_NEW_GMAIL_MESSAGE'
const triggerType = z.object({
  slug: z.string(), name: z.string(), description: z.string().nullish(),
  toolkit: z.object({ slug: z.string() }),
  type: z.string(), types: z.array(z.string()).optional(),
  config: z.object({ properties: z.record(z.string(), z.unknown()).optional() }).passthrough(),
})
const account = z.object({ user_id: z.string().nullish(), id: z.string(), status: z.string(), toolkit: z.object({ slug: z.string() }) })
const page = z.object({ items: z.array(triggerType), next_cursor: z.string().nullish() })

export class ComposioEvents {
  constructor(private readonly request = fetch, private readonly key = () => getServerProviderKey('composio')) {}

  private async call(path: string, data?: unknown, method = data ? 'POST' : 'GET') {
    const key = await this.key()
    if (!key) throw new Error('Composio is not configured.')
    const response = await this.request('https://backend.composio.dev/api/' + path, {
      method, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
      ...(data ? { body: JSON.stringify(data) } : {}),
    })
    if (!response.ok) throw new Error(`Composio request failed (${response.status}).`)
    return response.status === 204 ? null : await response.json() as unknown
  }

  async discover(toolkit: string, cursor?: string) {
    const query = new URLSearchParams({ toolkit_slugs: toolkit.toLowerCase(), limit: '25' })
    if (cursor) query.set('cursor', cursor)
    const result = page.parse(await this.call('v3.1/triggers_types?' + query))
    return {
      triggers: result.items.filter(t => t.toolkit.slug.toLowerCase() === toolkit.toLowerCase()).map(t => ({
        slug: t.slug, name: t.name, delivery: t.types ?? [t.type],
        fields: Object.keys(t.config.properties ?? {}), supportsReplyDraft: t.slug === INCOMING_GMAIL,
      })),
      nextCursor: result.next_cursor,
    }
  }

  async gmailAccounts(ownerId: string) {
    const query = new URLSearchParams({ user_ids: ownerId, account_type: 'PRIVATE', statuses: 'ACTIVE', toolkit_slugs: 'gmail', limit: '100' })
    const accounts = z.object({ items: z.array(account) }).parse(await this.call('v3/connected_accounts?' + query))
    return accounts.items.filter(a => (a.user_id == null || a.user_id === ownerId) && a.status === 'ACTIVE' && a.toolkit.slug.toLowerCase() === 'gmail').map(a => a.id)
  }

  async activate(ownerId: string, connectionId: string) {
    if (!(await this.gmailAccounts(ownerId)).includes(connectionId)) throw new Error('Reconnect the selected Gmail account.')
    const type = triggerType.parse(await this.call('v3.1/triggers_types/' + INCOMING_GMAIL))
    if (type.slug !== INCOMING_GMAIL || type.toolkit.slug.toLowerCase() !== 'gmail' || !type.config.properties?.labelIds)
      throw new Error('The Gmail inbox trigger is unavailable.')
    const result = await this.call('v3.1/trigger_instances/' + type.slug + '/upsert', {
      connected_account_id: connectionId, trigger_config: { labelIds: 'INBOX' },
    })
    const instance = z.object({ trigger_id: z.string().min(1), type: z.string().optional(), polling_interval: z.number().nullish() }).parse(result)
    await this.call('v3.1/trigger_instances/manage/' + encodeURIComponent(instance.trigger_id), { status: 'enable' }, 'PATCH')
    return { ...instance, type: instance.type ?? type.type }
  }

  async disable(triggerId: string) {
    await this.call('v3.1/trigger_instances/manage/' + encodeURIComponent(triggerId), { status: 'disable' }, 'PATCH')
  }

  // All paths and HTTP verbs are fixed here. No general proxy or send method is available to the model.
  private async gmail(connectionId: string, path: string, body?: unknown) {
    if (!connectionId) throw new Error('Select a Gmail account.')
    const response = z.object({ status: z.number(), data: z.unknown() }).parse(await this.call('v3.1/tools/execute/proxy', {
      connected_account_id: connectionId, endpoint: 'https://gmail.googleapis.com/gmail/v1/users/me/' + path,
      method: body ? 'POST' : 'GET', ...(body ? { body } : {}),
    }))
    if (response.status !== 200) throw new Error('Gmail could not complete the request.')
    return response.data
  }

  async address(connectionId: string) {
    return z.object({ emailAddress: z.string().email() }).parse(await this.gmail(connectionId, 'profile')).emailAddress
  }

  async thread(connectionId: string, threadId: string) {
    if (!/^[a-z0-9_-]+$/i.test(threadId)) throw new Error('Invalid thread.')
    return this.gmail(connectionId, 'threads/' + threadId)
  }

  async draft(connectionId: string, threadId: string, raw: string) {
    const data = await this.gmail(connectionId, 'drafts', { message: { threadId, raw } })
    const draft = z.object({ id: z.string(), message: z.object({ threadId: z.string() }) }).parse(data)
    return { id: draft.id, threadId: draft.message.threadId }
  }
}
