import 'server-only'
import { randomBytes } from 'node:crypto'
import { lazyConvex as convex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { getBaseUrl } from '@/server/web/app-url'
import { ConvexSlackState } from '../slack/convex-state'
import { startSlackRequest, type SlackRequester } from '../slack/slack-inbound'
import { answerSlackApproval } from '../slack/slack-actions'
import { verifyTeams, type TeamsActivity } from './verify'

export function teamsConfig() {
  const { TEAMS_APP_ID: appId, TEAMS_APP_PASSWORD: appPassword, TEAMS_APP_TENANT_ID: tenant, TEAMS_WORKSPACE_ID: workspaceId } = process.env
  return appId && appPassword && tenant && workspaceId ? { appId, appPassword, tenant, workspaceId } : null
}

async function createBot() {
  const config = teamsConfig()
  if (!config) throw new Error('Teams is not configured')
  const { appId, appPassword, tenant, workspaceId } = config
  const teamId = 'teams:' + tenant
  const [sdk, { createTeamsAdapter }] = await Promise.all([
    import(/* workflow-vm-exclusion */ 'chat'), import(/* workflow-vm-exclusion */ '@chat-adapter/teams'),
  ])
  const teams = createTeamsAdapter({
    appId, appPassword, appType: 'SingleTenant', appTenantId: tenant,
    webhookVerifier: (request, body) => verifyTeams(request, body, appId, tenant),
  })
  const bot = new sdk.Chat({
    userName: 'Overlay', adapters: { teams }, concurrency: 'concurrent',
    state: new ConvexSlackState() as unknown as ConstructorParameters<typeof sdk.Chat>[0]['state'],
  })
  const resolveRequester = async ({ slackUserId }: { slackUserId: string }) => {
    const result = await convex.query<SlackRequester | null>('integrations/teams:resolveRequesterByServer', {
      serverSecret: getInternalApiSecret(), teamId, slackUserId,
    }, { throwOnError: true })
    return result?.workspaceId === workspaceId ? result : null
  }
  type Incoming = Parameters<Parameters<typeof bot.onNewMention>[0]>
  const handle = async (thread: Incoming[0], message: Incoming[1]) => {
    const activity = message.raw as TeamsActivity
    const aadId = activity.from?.aadObjectId
    if (!aadId || message.author.isBot || message.author.isMe) return
    const dm = activity.conversation?.conversationType === 'personal'
    const text = message.text.replace(/^\s*@Overlay\b[:,]?\s*/i, '').trim()
    const requester = await resolveRequester({ slackUserId: aadId })
    if (!requester?.userId || !requester.principalId) {
      if (!dm || text.toLowerCase() !== 'link') {
        await thread.post('Send “link” in a private chat with Overlay in Teams to connect your account.')
        return
      }
      const code = randomBytes(16).toString('hex')
      await convex.mutation('integrations/slack:stateSet', {
        serverSecret: getInternalApiSecret(), key: 'teams:link:' + code, ttlMs: 600_000,
        value: { teamId, aadId, workspaceId },
      }, { throwOnError: true })
      await thread.post({ markdown: `Enter this code in [Connected apps](${getBaseUrl()}/app/settings?section=connected-apps&app=teams) within 10 minutes: \`${code}\`. Never share it.` })
      return
    }
    if (!text || (dm && text.toLowerCase() === 'link')) {
      await thread.post('Your account is linked. What would you like me to do?')
      return
    }
    const personal = dm && /^\/private\s+/i.test(text)
    const channel = activity.channelData?.channel?.id ?? activity.conversation!.id!.split(';')[0]
    const root = activity.replyToId ?? activity.id
    const permalink = dm ? `https://teams.microsoft.com/l/chat/0/0?users=28:${appId}`
      : `https://teams.microsoft.com/l/message/${encodeURIComponent(channel)}/${encodeURIComponent(root ?? '')}`
    try {
      await startSlackRequest({
        workspaceId, userId: requester.userId, principalId: requester.principalId, slackUserId: aadId,
        prompt: personal ? text.replace(/^\/private\s+/i, '') : text, agentRole: personal ? 'personal_chief' : 'workspace_chief',
        origin: { platform: 'teams', teamId, channelId: thread.id, threadTs: dm ? (personal ? 'private' : 'workspace') : root ?? thread.id,
          kind: dm ? 'dm' : 'channel', permalink },
      })
    } catch (_error) {
      await thread.post('Overlay couldn’t start this request. Check your workspace in Overlay.')
    }
  }
  bot.onDirectMessage(handle)
  bot.onNewMention(handle)
  bot.onAction(['teams_approve', 'teams_deny'], async event => {
    const aadId = (event.raw as TeamsActivity).from?.aadObjectId
    if (!aadId || typeof event.value !== 'string') return
    const result = await answerSlackApproval({ teamId, slackUserId: aadId, value: event.value, approved: event.actionId === 'teams_approve' }, { resolveRequester })
    if (result === 'approved' || result === 'denied') await bot.thread(event.threadId).post(`Request ${result}.`)
  })
  await bot.initialize()
  return Object.assign(bot, { sdk })
}

let singleton: ReturnType<typeof createBot> | undefined
export function getTeamsBot() {
  return singleton ??= createBot().catch(error => { singleton = undefined; throw error })
}

export async function postTeams(input: { teamId: string; workspaceId: string; channelId: string }, markdown: string,
  approval?: { value: string; title: string; url: string }) {
  const config = teamsConfig()
  if (!config || input.workspaceId !== config.workspaceId || input.teamId !== 'teams:' + config.tenant) return
  const bot = await getTeamsBot()
  const thread = bot.thread(input.channelId)
  if (!approval) {
    await thread.post({ markdown })
    return
  }
  const { Actions, Button, Card, CardText, LinkButton } = bot.sdk
  await thread.post(Card({ title: approval.title, children: [CardText(markdown), Actions([
    Button({ id: 'teams_approve', label: 'Approve', value: approval.value, style: 'primary' }),
    Button({ id: 'teams_deny', label: 'Deny', value: approval.value, style: 'danger' }),
    LinkButton({ label: 'Open in Overlay', url: approval.url }),
  ])] }))
}
