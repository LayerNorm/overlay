import { NextResponse, type NextRequest } from 'next/server'
import { isAutomatedCaller, type AppApiRouteContext } from '@/server/app-api/bff-context'
import { getOverlayServerContext } from '@/server/bootstrap'
import { lazyConvex } from '@/server/database/lazy-convex'
import { getInternalApiSecret } from '@/server/shared/internal-api-secret'
import { ComposioEvents } from '@/server/integrations/composio-events'
import { EventRuleChange } from '@/shared/schemas/automations'

type Binding = { connectionId: string; email: string; agentId: string; revision: number; triggerId?: string }

async function resume(rule: Binding, scope: { ownerId: string; workspaceId: string; serverSecret: string }, provider: ComposioEvents) {
  const { connectionId, email, agentId, revision } = rule
  const configure = (changes: Record<string, unknown>) => lazyConvex.mutation('automations/events:configure',
    { ...scope, connectionId, email, agentId, revision, ...changes }, { throwOnError: true })
  try {
    if (!(await provider.gmailAccounts(scope.ownerId)).includes(connectionId)
      || (await provider.address(connectionId)).toLowerCase() !== email) throw new Error('Reconnect Gmail')
    const active = await provider.activate(scope.ownerId, connectionId)
    if (!await configure({ operation: 'activate', triggerId: active.trigger_id, delivery: active.type })) throw new Error('Rule changed')
    return NextResponse.json({ success: true })
  } catch (_error) {
    await configure({ operation: 'pause' }).catch((_failure) => null)
    return NextResponse.json({ error: 'Could not resume. Check your Gmail connection and refresh the automation.' }, { status: 409 })
  }
}

export async function POST(_request: NextRequest, context: AppApiRouteContext) {
  const { auth, workspace } = context
  if (isAutomatedCaller(auth)) return NextResponse.json({ error: 'Sign in to manage this automation.' }, { status: 403 })
  const parsed = EventRuleChange.safeParse(context.parsedJson)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid change.' }, { status: 400 })
  const { operation } = parsed.data
  const scope = { ownerId: auth.userId, workspaceId: workspace.workspace.id, serverSecret: getInternalApiSecret() }
  const authorization = context.authorization ?? getOverlayServerContext().authorizationService
  const subject = await authorization.resolveSubject(auth.userId)
  if (!authorization.checkResolvedCapability(subject, 'automations.use').allowed
    || (operation === 'resume' && !authorization.checkResolvedCapability(subject, 'integrations.use').allowed))
    return NextResponse.json({ error: 'Automation access denied.' }, { status: 403 })
  const binding = await lazyConvex.mutation<Binding>('automations/events:manage', { ...scope, ...parsed.data })
  if (!binding) return NextResponse.json({ error: 'Automation changed or is unavailable. Refresh and try again.' }, { status: 409 })
  const provider = new ComposioEvents()
  if (operation === 'resume') return resume(binding, scope, provider)
  if (operation !== 'edit' && binding.triggerId) {
    try {
      await provider.disable(binding.triggerId)
    } catch (_error) {
      return NextResponse.json({ success: true, warning: 'Drafting stopped. Composio may still deliver notifications.' })
    }
  }
  return NextResponse.json({ success: true })
}
