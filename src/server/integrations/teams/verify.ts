import { createRemoteJWKSet, jwtVerify } from 'jose'

const keys = createRemoteJWKSet(new URL('https://login.botframework.com/v1/.well-known/keys'))

export type TeamsActivity = {
  channelId?: string
  serviceUrl?: string
  conversation?: { id?: string; tenantId?: string; conversationType?: string }
  channelData?: { tenant?: { id?: string }; channel?: { id?: string } }
  from?: { aadObjectId?: string }
  id?: string
  replyToId?: string
}

export function acceptsActivity(activity: TeamsActivity, tenant: string, service: unknown) {
  const { conversation, channelData, serviceUrl } = activity
  const tenants = [conversation?.tenantId, channelData?.tenant?.id].filter(Boolean)
  return activity.channelId === 'msteams' && !!conversation?.id && !!tenants.length && tenants.every(id => id === tenant)
    && ['personal', 'channel'].includes(conversation.conversationType ?? '')
    && !!serviceUrl && serviceUrl === service && /^https:\/\/smba\.trafficmanager\.net\//i.test(serviceUrl)
}

export async function verifyTeams(request: Request, body: string, appId: string, tenant: string) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return false
  const { payload } = await jwtVerify(token, keys, {
    issuer: 'https://api.botframework.com', audience: appId, algorithms: ['RS256'], requiredClaims: ['exp', 'nbf'],
  })
  return acceptsActivity(JSON.parse(body), tenant, payload.serviceurl)
}
