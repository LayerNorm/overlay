'use client'

import { useConvex } from 'convex/react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '@overlay/ui/primitives'
import { ProviderLogo } from '@overlay/ui/ai'
import type { WorkspaceSummary } from '@overlay/workspace-contracts'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { Creature } from '@/components/orb/Creature'
import { useByokModels } from '@/components/providers/useByokModels'
import { SidebarAccountAvatar } from '@overlay/shell-react'
import { useAuth } from '@/contexts/AuthContext'
import { subscriptionLogo } from '@/features/settings/components/subscription-connection-client'
import { useLiveWorkspaceBilling } from '@/hooks/use-billing'
import { useLiveWorkspacePrincipals } from '@/hooks/use-workspace-members'
import type { OnboardingSession } from '@/shared/onboarding/session'
import { firstName as nameToUse } from '@/shared/workspaces/default-name'
import { requestOnboarding, skipOnboarding } from '../onboarding-client'
import { AppLogo } from '../onboarding-logos'
import { useAppConnections } from '../useAppConnections'
import { StoryApps } from '../story/StoryApps'
import { NameForm, RoleForm, TaskForm } from '../story/StoryForms'
import { PILL } from '../story/StoryList'
import { StoryStage } from '../story/StoryStage'
import { listNames, STOP, STORY_APPS } from '../story/story-content'
import { MEMBER_APPS, PURPOSES, purposeOfRole, type PurposeId, type WelcomeAnswers } from './setup-content'
import { saveTask, startTask } from './setup-requests'
import type { SetupEnd } from './WorkspaceSetup'
import { messageOf, useSetupScript } from './useSetupScript'
import styles from '../story/story.module.css'

/** How many faces a message shows before it counts the rest. */
const FACES = 6
const TOOL_NAMES = new Map([...STORY_APPS, ...MEMBER_APPS].map((app) => [app.key as string, app.name]))

/**
 * The short hello for someone invited to a workspace: who is here, what is already connected, their own apps and a first
 * task. Someone new to Overlay (`account`) is first asked their name and what they do, which completes their account's
 * setup too.
 */
export function WorkspaceWelcome({ workspace, invitedBy, account, onEnd }: {
  workspace: Pick<WorkspaceSummary, 'id' | 'name'>
  invitedBy?: string
  /** The account's own setup, when it has not been done yet. */
  account: OnboardingSession | null
  onEnd(workspaceId: string, end: SetupEnd): void
}) {
  const { user } = useAuth()
  const convex = useConvex()
  const accountName = nameToUse(user?.firstName) || ''
  const host = nameToUse(invitedBy) || invitedBy
  const session = useRef(account)
  const [purpose, setPurpose] = useState<PurposeId>('other')
  const [hero, setHero] = useState<'big' | 'small'>('big')
  const [ending, setEnding] = useState(false)
  const principals = useLiveWorkspacePrincipals(workspace.id)
  const billing = useLiveWorkspaceBilling(workspace.id)
  const { connections } = useByokModels()
  const shared = useAppConnections({ workspaceId: workspace.id, scope: 'workspace' })
  const own = useAppConnections({ workspaceId: workspace.id, scope: 'personal' })
  const { items, leaving, busy, error, setError, gone, setGone, landing, sidebar, setSidebar, slots, taskCard, stage, main, scroller, layer, sleep, say, reply, clear, ask, answer, dropControl, stop, attempt, insist, landTask } = useSetupScript<WelcomeAnswers>()
  const ai = useMemo(() => connections.filter((item) => item.scope === 'workspace' && item.status === 'active' && !item.isDefault), [connections])
  const live = useRef({ principals, billing, ai, apps: shared.connected })
  useEffect(() => { live.current = { principals, billing, ai, apps: shared.connected } })

  /** Marks the account's own setup done, so it never asks again what this conversation just did. */
  const closeAccount = useCallback(async () => {
    if (!session.current) return
    await skipOnboarding(workspace.id)
    session.current = null
  }, [workspace.id])
  const end = useCallback((finished: boolean, started: boolean) => onEnd(workspace.id, { finished, started, unsent: [], sent: 0 }), [onEnd, workspace.id])

  const script = async () => {
    await sleep(700, true); setHero('small'); await sleep(600, true)
    let you = accountName || 'friend'
    if (session.current) {
      const tell = async (value: string) => {
        const { runId, revision } = session.current!
        const result = await requestOnboarding(workspace.id, { action: 'answer', value, runId, revision })
        if (result.session) session.current = result.session
      }
      await say('Hi! I’m Overlay.')
      await say(`${host ? `${host} invited you` : 'You’ve been invited'} to ${workspace.name}. What can I call you?`)
      you = await ask('name')
      reply(you)
      await insist(() => tell(you))
      await say(`Nice to meet you, ${you}! What do you do?`)
      const role = await ask('role')
      reply(role)
      setPurpose(purposeOfRole(role))
      await insist(() => tell(role))
      await clear()
      await say('This is your team.')
    } else {
      await say(`Welcome to ${workspace.name}, ${you}!`)
      await say(host ? `${host} invited you. This is your team.` : 'This is your team.')
    }
    for (let tries = 0; tries < 30 && (!live.current.principals || live.current.apps === null); tries++) await sleep(150)
    const present = live.current.principals?.items ?? []
    const people = present.filter((item) => item.principalType !== 'agent')
    const agents = present.filter((item) => item.principalType === 'agent')
    if (people.length) await say(<Present rest={people.length - FACES}>{people.slice(0, FACES).map((person) => <span key={person.principalId}><SidebarAccountAvatar name={person.name} photoUrl={person.photoUrl} className="size-6 border border-(--border) text-xs [&>span]:bg-(--background)" />{nameToUse(person.name) || person.name}</span>)}</Present>)
    await say(<>And these are your AI coworkers. Ask me for anything, and I’ll bring in the right one.
      <Present rest={agents.filter((agent) => !agent.isDefault).length - FACES + 1}>
        <span><OverlayMark size={24} label="" />Overlay</span>
        {agents.filter((agent) => !agent.isDefault).slice(0, FACES - 1).map((agent) => <span key={agent.principalId}><Creature shape={agent.avatarShape} color={agent.avatarColor} size={24} label="" animated={false} />{agent.name}</span>)}
      </Present></>)
    const tools = live.current.apps instanceof Set ? [...live.current.apps] : []
    if (live.current.ai.length || tools.length) await say(<>{host ? `${host} already connected these for everyone, so they’re ready to use.` : 'These are already connected for everyone, so they’re ready to use.'}
      <Present rest={live.current.ai.length + tools.length - FACES * 2}>
        {live.current.ai.slice(0, FACES).map((item) => <span key={item._id}><ProviderLogo provider={subscriptionLogo(item.providerId)} size={18} />{item.displayName}</span>)}
        {tools.slice(0, FACES).map((key) => <span key={key}><span className="size-6 overflow-hidden rounded-[7px] border border-(--border)"><AppLogo slug={key} size={15} /></span>{TOOL_NAMES.get(key) ?? key.charAt(0).toUpperCase() + key.slice(1).replaceAll('_', ' ')}</span>)}
      </Present></>)
    await ask('ready')
    await clear()
    await say('Want to add your own apps? Only you can use these.')
    const names = await ask('apps')
    reply(names.length ? `Connected ${listNames(names)}` : 'Skip for now')
    await say(names.length ? 'Thanks, that helps a lot.' : 'No problem. You can connect them anytime in Extensions.')
    await sleep(600)
    await clear()
    setSidebar((now) => ({ ...now, current: 'work' }))
    await say('What can I help you with first?')
    let taskId = ''
    let draft = await ask('task')
    while (!await attempt(async () => { taskId = await saveTask(convex, workspace.id, draft, taskId || undefined) })) draft = await ask('task', true)
    await landTask()
    dropControl('task')
    const canRun = live.current.billing?.executionAccess?.canExecute === true
    setEnding(true)
    await insist(async () => {
      if (canRun) await startTask(convex, workspace.id, taskId)
      await closeAccount()
    })
    await say(canRun ? 'Saved on Work, and assigned to me.' : 'Saved on Work. Start it whenever you’re ready.')
    await sleep(900)
    await clear()
    await say(`Let’s get started, ${you}!`)
    await sleep(1000)
    setGone(true)
    await sleep(420, true)
    end(true, canRun)
  }
  const scriptRef = useRef(script)
  useEffect(() => { scriptRef.current = script })
  useEffect(() => {
    void scriptRef.current().catch((failure: unknown) => { if (failure !== STOP) setError(messageOf(failure)) })
    return stop
  }, [setError, stop])

  const skip = async () => {
    stop()
    // If this can't be saved the workspace still opens; the account's own setup then asks next time.
    await closeAccount().catch(() => undefined)
    end(false, false)
  }
  const control = (id: keyof WelcomeAnswers): ReactNode => {
    switch (id) {
      case 'name': return <NameForm initial={accountName} fromAccount={accountName} onAnswer={(value) => answer('name', value)} />
      case 'role': return <RoleForm saved="" onAnswer={(value) => answer('role', value)} />
      case 'ready': return <Button variant="primary" size="sm" className={PILL} onClick={() => answer('ready', undefined)}>Continue</Button>
      case 'apps': return <StoryApps apps={MEMBER_APPS} connections={own} workspaceId={workspace.id} scope="personal" onAnswer={(value) => answer('apps', value)} />
      case 'task': return <TaskForm initial="" suggestions={PURPOSES[purpose].tasks} busy={busy} card={taskCard} onAnswer={(value) => answer('task', value)} />
      case 'retry': return <Button variant="secondary" size="sm" className={PILL} onClick={() => answer('retry', undefined)}>Try again</Button>
    }
  }
  return <StoryStage stage={stage} main={main} scroller={scroller} layer={layer} sidebar={sidebar} landing={landing} slots={slots} initial={accountName} hero={hero} leaving={leaving} gone={gone} items={items} error={error} control={control} busy={busy}
    leave={ending ? null : <Button variant="ghost" size="sm" className={styles.skip} disabled={busy} onClick={() => void skip()}>Skip</Button>} />
}

function Present({ rest, children }: { rest: number; children: ReactNode }) {
  return <span className={styles.present}>{children}{rest > 0 ? <span className="text-muted-foreground">and {rest} more</span> : null}</span>
}
