'use client'

import { useConvex } from 'convex/react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@overlay/ui/primitives'
import type { WorkspaceSummary } from '@overlay/workspace-contracts'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { isDesktopShell } from '@/components/desktop/desktop-bridge-loader'
import { Creature } from '@/components/orb/Creature'
import { useByokModels } from '@/components/providers/useByokModels'
import { useAuth } from '@/contexts/AuthContext'
import { useLiveWorkspaceBilling } from '@/hooks/use-billing'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { WORK_KINDS } from '@/shared/ai/gateway/model-suggestions'
import { PLAN_TIER_MIN_AMOUNT_CENTS, type PaidPlanTier } from '@/shared/billing/billing-pricing'
import { currentLegalAcceptancePayload } from '@/shared/legal/legal-documents'
import { firstName as nameToUse } from '@/shared/workspaces/default-name'
import { navigateToOnboardingCheckout } from '../checkout-navigation'
import { trackOnboarding } from '../onboarding-analytics'
import { OnboardingPaymentState } from '../OnboardingPayment'
import { useAppConnections } from '../useAppConnections'
import { StoryApps } from '../story/StoryApps'
import { StoryPlans } from '../story/StoryControls'
import { NameForm, TaskForm } from '../story/StoryForms'
import { PILL } from '../story/StoryList'
import { StoryProviders } from '../story/StoryProviders'
import { StoryStage } from '../story/StoryStage'
import { listNames, STOP, STORY_APPS, type Plan } from '../story/story-content'
import { NEW_PROGRESS, purposeOf, PURPOSES, readSetupProgress, SETUP_STEPS, writeSetupProgress, type SetupAnswers, type SetupProgress, type SetupStep } from './setup-content'
import { AgentsForm, PurposeForm } from './SetupForms'
import { addAgents, giveAgentsWorkspaceAi, openToTeam, saveTask, startTask } from './setup-requests'
import { messageOf, useSetupScript } from './useSetupScript'
import styles from '../story/story.module.css'

/**
 * Setting up a workspace: the account's onboarding conversation without what Overlay already knows. It asks for a name,
 * what the workspace is for, its AI, its apps, a first task and its plan. Every workspace is asked for its own AI and
 * apps; nothing carries over from another one.
 */
export type SetupEnd = { finished: boolean; started: boolean; unsent: string[]; sent: number }

const checkoutReturn = () => new URLSearchParams(window.location.search).has('onboarding_billing')

export function WorkspaceSetup({ workspace, onCreate, onCancel, onEnd }: {
  /** Null until it is created here. */
  workspace: Pick<WorkspaceSummary, 'id' | 'name'> | null
  onCreate(name: string, key: string): Promise<Pick<WorkspaceSummary, 'id' | 'name'>>
  onCancel(): void
  onEnd(workspaceId: string, end: SetupEnd): void
}) {
  const { user } = useAuth()
  const convex = useConvex()
  const you = nameToUse(user?.firstName) || 'friend'
  const place = useRef(workspace)
  useEffect(() => { if (workspace) place.current = workspace }, [workspace])
  const workspaceId = workspace?.id ?? ''
  const name = workspace?.name ?? ''
  const billing = useLiveWorkspaceBilling(workspace?.id)
  const { connections } = useByokModels()
  const apps = useAppConnections({ workspaceId, scope: 'workspace' })
  const [creationKey] = useState(() => crypto.randomUUID())
  const [progress, setProgress] = useState<SetupProgress>(() => (workspace ? readSetupProgress(workspace.id) : NEW_PROGRESS))
  const [initial] = useState<SetupStep>(() => (workspace ? progress.step : 'name'))
  const [step, setStep] = useState<SetupStep>(initial)
  const [plan, setPlan] = useState<Plan>(progress.chosen ?? 'teams')
  const [hero, setHero] = useState<'big' | 'small'>(initial === 'name' ? 'big' : 'small')
  const [ending, setEnding] = useState(false)
  const { items, leaving, busy, error, setError, gone, setGone, landing, sidebar, setSidebar, slots, taskCard, stage, main, scroller, layer, sleep, say, reply, clear, ask, answer, dropControl, stop, restart, attempt, insist, fly, landTask } = useSetupScript<SetupAnswers>()
  const rosterEnd = useRef<HTMLSpanElement>(null)

  // The script outlives renders, so it reads what changes under it through refs.
  const live = useRef({ billing, connections })
  useEffect(() => { live.current = { billing, connections } })
  const saved = useRef(progress)
  const save = useCallback((change: Partial<SetupProgress>) => {
    saved.current = { ...saved.current, ...change }
    setProgress(saved.current)
    if (place.current) writeSetupProgress(place.current.id, saved.current)
  }, [])

  const loadedBilling = useCallback(async () => {
    for (let tries = 0; tries < 60 && live.current.billing === undefined; tries++) await sleep(150)
    if (!live.current.billing) throw new Error('Workspace billing is unavailable right now. Please try again.')
    return live.current.billing
  }, [sleep])
  /** Checkout leaves the page; setup picks up at the plan when it returns. */
  const openCheckout = useCallback(async (planTier: PaidPlanTier) => {
    const id = place.current!.id
    if (!(await loadedBilling()).initialized) await overlayAppClient.workspaces.initializeBilling(id)
    const { url } = await overlayAppClient.workspaces.createBillingCheckout(id, {
      planTier, planAmountCents: PLAN_TIER_MIN_AMOUNT_CENTS[planTier], topUpAmountCents: 800, autoTopUpEnabled: false, returnTo: 'onboarding', ...currentLegalAcceptancePayload(),
    })
    if (!url) throw new Error('Checkout could not be opened. Your setup is saved.')
    trackOnboarding('onboarding_checkout_opened', { planTier })
    navigateToOnboardingCheckout(url)
  }, [loadedBilling])

  const finish = useCallback(async (how: 'start' | 'draft') => {
    setEnding(true)
    const { id } = place.current!
    const { agents, invites, taskId } = saved.current
    const unsent = await insist(async () => {
      const { billingEnabled, subscription } = await loadedBilling()
      const team = billingEnabled === false || (how === 'start' && subscription?.planTier === 'teams')
      const failed = team ? await openToTeam(id, agents, invites) : []
      if (how === 'start' && taskId) await startTask(convex, id, taskId)
      return failed
    })
    await clear()
    await say(`Let’s get started, ${you}!`)
    await sleep(1000)
    setGone(true)
    await sleep(420, true)
    writeSetupProgress(id, null)
    onEnd(id, { finished: true, started: how === 'start', unsent, sent: how === 'start' ? invites.length - unsent.length : 0 })
  }, [clear, convex, insist, loadedBilling, onEnd, say, setGone, sleep, you])

  const scenes: Record<SetupStep, () => Promise<'start' | 'draft' | void>> = {
    name: async () => {
      await sleep(700, true); setHero('small'); await sleep(600, true)
      await say(`Let’s set up a new workspace, ${you}.`)
      await say('I already know you, so this will be quick. What should we call it?')
      let wanted = await ask('workspaceName')
      while (!await attempt(async () => { place.current = await onCreate(wanted, `${creationKey}:${wanted}`) })) wanted = await ask('workspaceName')
      reply(place.current!.name)
      save({ step: 'work' })
      await say(`${place.current!.name} it is.`)
      await sleep(500)
    },
    work: async () => {
      await clear()
      await say(initial === 'name' ? `What will ${place.current!.name} work on?` : `Let’s set up ${place.current!.name}. What will it work on?`)
      const words = await ask('purpose')
      reply(words)
      const purpose = purposeOf(words)
      save({ purpose })
      await say(PURPOSES[purpose].agents.length > 1 ? 'Got it. Here’s who I’d bring in to help.' : 'Got it. I’d start with one helper.')
      let chosen = await ask('agents')
      let added = saved.current.agents
      while (!await attempt(async () => { added = await addAgents(convex, place.current!.id, chosen) })) chosen = await ask('agents', true)
      for (const agent of added.filter((item) => !saved.current.agents.some((here) => here.id === item.id))) {
        await fly(stage.current?.querySelector<HTMLElement>(`[data-agent-face="${agent.name}"]`), rosterEnd.current)
        save({ agents: [...saved.current.agents, agent] })
      }
      dropControl('agents')
      const names = listNames(chosen.map((agent) => agent.name))
      reply(names ? `Add ${names}` : 'Skip for now')
      await say(!names ? 'No problem. You can add them anytime.' : chosen.length > 1 ? 'They’re in. You can add more anytime.' : `${names} is in. You can add more anytime.`)
      await sleep(600)
    },
    ai: async () => {
      await clear()
      await say(`Which AI should ${place.current!.name} use?`)
      await say('Each workspace has its own, so connect one here. Everyone you invite can use it.')
      const connected = await ask('ai')
      reply(connected.length ? `Connected ${listNames(connected)}` : 'Skip for now')
      if (connected.length) await insist(() => giveAgentsWorkspaceAi(convex, place.current!.id, live.current.connections, saved.current.agents, PURPOSES[saved.current.purpose].kind))
      await say(connected.length ? `Great. ${place.current!.name}’s agents will use it first.` : 'No problem. A paid plan comes with Overlay’s own models.')
      await sleep(600)
    },
    apps: async () => {
      await clear()
      await say(`Which apps should everyone in ${place.current!.name} be able to use?`)
      const names = await ask('apps')
      reply(names.length ? `Connected ${listNames(names)}` : 'Skip for now')
      await say(names.length ? 'Thanks, that helps a lot.' : 'No problem. You can connect them anytime in Extensions.')
      await sleep(600)
    },
    task: async () => {
      await clear()
      setSidebar((now) => ({ ...now, current: 'work' }))
      await say('Let’s get to work!')
      await say('Create the first task and assign it to me.')
      const keep = async (task: string) => save({ task, taskId: await saveTask(convex, place.current!.id, task, saved.current.taskId) })
      let draft = await ask('task')
      while (!await attempt(() => keep(draft))) draft = await ask('task', true)
      await landTask()
      dropControl('task')
      await say('Saved on Work. I’ll pick it up as soon as you’re set up.')
      await sleep(900)
    },
    plan: async () => {
      await clear()
      setSidebar((now) => ({ ...now, current: 'work', badge: true }))
      const back = checkoutReturn()
      if (back) await say('Welcome back! Let me check on your plan.')
      const summary = await insist(loadedBilling)
      const access = summary.executionAccess
      if (summary.billingEnabled === false || access?.canExecute) return 'start'
      if (back || access?.state === 'payment_pending') return ask('payment')
      await say(`Last one. Is ${place.current!.name} for a team, or just you?`)
      const choice = await ask('plan')
      reply(choice === 'teams' ? 'Teams, with my team' : choice === 'free' ? 'Free, just me' : 'Personal, just me')
      if (choice === 'free') return 'draft'
      await say(choice === 'teams' && saved.current.invites.length ? 'Great. I’ll send the invites once your plan is ready.' : 'Perfect. Let’s set up your plan.')
      await sleep(400)
      await insist(() => openCheckout(choice))
      // The page usually leaves for checkout. The Chrome side panel and Overlay Desktop open it elsewhere, so this waits for it.
      await say(isDesktopShell() ? 'Finish checkout in your browser. I’ll be right here.' : 'Finish checkout in the new tab. I’ll be right here.')
      return ask('payment')
    },
  }

  /** Plays the conversation from one step to the end, replacing whatever was playing. */
  const play = async (from: SetupStep) => {
    restart()
    setError(null)
    try {
      for (const at of SETUP_STEPS.slice(SETUP_STEPS.indexOf(from))) {
        setStep(at)
        if (at !== 'name') save({ step: at })
        const how = await scenesRef.current[at]()
        if (how) return await finish(how)
      }
    } catch (failure) { if (failure !== STOP) setError(messageOf(failure)) }
  }
  const scenesRef = useRef(scenes)
  const playRef = useRef(play)
  useEffect(() => { scenesRef.current = scenes; playRef.current = play })
  useEffect(() => {
    void playRef.current(initial)
    return stop
  }, [initial, stop])

  const { kind, agents, tasks } = PURPOSES[progress.purpose]
  const control = (id: keyof SetupAnswers): ReactNode => {
    switch (id) {
      case 'workspaceName': return <NameForm initial="" label="Workspace name" placeholder="Acme" autoComplete="organization" busy={busy} onAnswer={(value) => answer('workspaceName', value)} />
      case 'purpose': return <PurposeForm onAnswer={(value) => answer('purpose', value)} />
      case 'agents': return <AgentsForm agents={agents} busy={busy} onAnswer={(value) => answer('agents', value)} />
      case 'ai': return <StoryProviders workspaceId={workspaceId} workspaceName={name} scope="workspace" recommend={{ provider: WORK_KINDS[kind].ai === 'anthropic' ? 'claude' : 'chatgpt', label: `Good for ${WORK_KINDS[kind].noun}` }} onAnswer={(value) => answer('ai', value)} />
      case 'apps': return <StoryApps apps={STORY_APPS} connections={apps} workspaceId={workspaceId} scope="workspace" onAnswer={(value) => answer('apps', value)} />
      case 'task': return <TaskForm initial={progress.task ?? ''} suggestions={tasks} busy={busy} card={taskCard} onAnswer={(value) => answer('task', value)} />
      case 'plan': return <StoryPlans plan={plan} onPlan={setPlan} busy={busy} note="Each workspace has its own plan. Your other workspaces don’t change." onContinue={(emails) => { save({ chosen: plan, invites: plan === 'teams' ? emails : [] }); answer('plan', plan) }} />
      case 'payment': return <div className={styles.panel}><OnboardingPaymentState workspaceId={workspaceId} workspaceName={name} personal={progress.chosen === 'personal'} showReply={false} summary={billing} title={progress.task ?? ''} disabled={busy}
        onPrepare={async () => undefined} onStart={async () => answer('payment', 'start')} onFinishSetup={async () => answer('payment', 'draft')} onEdit={() => void play('task')} /></div>
      case 'retry': return <Button variant="secondary" size="sm" className={PILL} onClick={() => answer('retry', undefined)}>Try again</Button>
    }
  }

  const index = SETUP_STEPS.indexOf(step)
  const leave = ending ? null : workspace
    ? <Button variant="ghost" size="sm" className={styles.skip} disabled={busy} onClick={() => { stop(); writeSetupProgress(workspace.id, null); onEnd(workspace.id, { finished: false, started: false, unsent: [], sent: 0 }) }}>Skip setup</Button>
    : <Button variant="ghost" size="sm" className={styles.skip} disabled={busy} onClick={() => { stop(); onCancel() }}>Cancel</Button>
  return <StoryStage stage={stage} main={main} scroller={scroller} layer={layer} sidebar={sidebar} landing={landing} slots={slots} initial={you} hero={hero} leaving={leaving} gone={gone} items={items} error={error} control={control} busy={busy} leave={leave}
    onBack={index > 1 && !ending ? () => void play(SETUP_STEPS[index - 1]!) : undefined}
    side={<aside className={styles.roster} data-shown={Boolean(workspace) && sidebar.current === 'agents'} aria-hidden>
      <h2>Agents</h2>
      <span className={styles.member}><OverlayMark size={22} label="" />Overlay</span>
      {progress.agents.map((agent) => <span key={agent.id} className={styles.member}><Creature shape={agent.shape} color={agent.color} size={22} label="" animated={false} />{agent.name}</span>)}
      <span ref={rosterEnd} className="ml-2 block size-6" />
    </aside>} />
}
