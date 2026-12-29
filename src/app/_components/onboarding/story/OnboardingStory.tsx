'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { Button } from '@overlay/ui/primitives'
import type { Capability } from '@overlay/desktop-bridge'
import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { isDesktopShell } from '@/components/desktop/desktop-bridge-loader'
import { Creature } from '@/components/orb/Creature'
import { useAuth } from '@/contexts/AuthContext'
import { plural } from '@/features/chat-import/lib/apps'
import { useAddMemories, useRecentImports } from '@/features/knowledge/hooks/useMemoryImports'
import { memoryCount } from '@/features/knowledge/lib/memory-topics'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { PLAN_TIER_MIN_AMOUNT_CENTS, type PaidPlanTier } from '@/shared/billing/billing-pricing'
import { currentLegalAcceptancePayload } from '@/shared/legal/legal-documents'
import { ONBOARDING_TOOL_LABELS, onboardingChoices, type OnboardingAction, type OnboardingSession, type OnboardingSessionResponse } from '@/shared/onboarding/session'
import { firstName as nameToUse } from '@/shared/workspaces/default-name'
import { onboardingRequestInit, requestOnboarding } from '../onboarding-client'
import { OnboardingContext } from '../OnboardingContext'
import { OnboardingPaymentState } from '../OnboardingPayment'
import { useOnboardingConnections } from '../OnboardingTools'
import { navigateToOnboardingCheckout } from '../checkout-navigation'
import { trackOnboarding } from '../onboarding-analytics'
import { CREW, exportsTalk, IN_MORE, lastScreen, listNames, RAIL, readInvites, resumeScreen, screensFor, stepOf, STOP, STORY_APPS, TOUR, writeInvites, type Control, type Ending, type Plan, type Screen } from './story-content'
import { StoryApps, StoryPlans } from './StoryControls'
import { StoryComputer } from './StoryDesktop'
import { flyCard, flyIcon } from './story-flights'
import { StoryRail, type Sidebar } from './StoryRail'
import { NameForm, RoleForm, TaskForm, UsesForm } from './StoryForms'
import { PILL } from './StoryList'
import { StoryAgentContext, StoryExports } from './StoryImports'
import { memoryRequestId } from '../memory-request'
import { StoryProviders } from './StoryProviders'
import { useConversation } from './useConversation'
import styles from './story.module.css'

/**
 * New accounts' onboarding: Overlay texts the person, who answers under each message, and the app's sidebar appears as
 * they talk (internal/plans/ONBOARDING_STORY_PLAN.md). The server keeps the steps, the answers and the transcript.
 */

type Props = {
  session: OnboardingSession
  billingSummary: WorkspaceBillingSummaryResponse
  workspaceName: string
  personal: boolean
  onChange(result: OnboardingSessionResponse): void
  onSkip(): void
}

type StepAction =
  | { action: 'answer'; value: string }
  | { action: 'back' }
  | { action: 'advance'; broughtMemories?: boolean; connectedTools?: typeof STORY_APPS }

const isCheckoutReturn = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('onboarding_billing')
const messageOf = (failure: unknown) => (failure instanceof Error ? failure.message : 'Something went wrong. Your progress is saved.')

/** The steps this device has. The desktop app's bridge may still be answering, so its own stay until it has. */
function useScreens() {
  const desktop = useDesktopBridge()
  const can = (...needs: Capability[]) => isDesktopShell() && (!desktop || needs.every((need) => desktop.info.capabilities.includes(need)))
  return { desktop, screens: screensFor({ import: can('localSetup'), computer: can('localComputer', 'agentHost') }) }
}

function sidebarAt(screen: Screen): Sidebar {
  const toured = screen === 'task' || screen === 'plan'
  return { shown: toured, lit: new Set(toured ? [...RAIL, ...IN_MORE].map((item) => item.key) : []), current: toured ? 'work' : null, badge: screen === 'plan', tip: null, menu: [] }
}

export function OnboardingStory({ session, billingSummary, workspaceName, personal, onChange, onSkip }: Props) {
  const { user } = useAuth()
  const accountName = nameToUse(user?.firstName) || ''
  const { desktop, screens } = useScreens()
  const [checkoutReturn] = useState(isCheckoutReturn)
  // Where the saved session left off.
  const [initial] = useState<Screen>(() => resumeScreen(session, screens, checkoutReturn))
  const [screen, setScreen] = useState<Screen>(initial)
  const [hero, setHero] = useState<'hidden' | 'big' | 'small'>(initial === 'name' ? 'hidden' : 'small')
  const [sidebar, setSidebar] = useState<Sidebar>(() => sidebarAt(initial))
  const [landing, setLanding] = useState<string | null>(null)
  const [ending, setEnding] = useState(false)
  const [gone, setGone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [plan, setPlan] = useState<Plan>(personal ? 'personal' : 'teams')
  const connections = useOnboardingConnections(session, { allApps: true })
  const addMemories = useAddMemories(session.workspaceId)
  const imports = useRecentImports(session.workspaceId)
  const { items, leaving, scroller, reduce, sleep, say, reply, clear, ask, answer, dropControl, stop, restart } = useConversation()

  const stage = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const icons = useRef<HTMLDivElement>(null)
  const slots = useRef(new Map<string, HTMLSpanElement>())
  const taskCard = useRef<HTMLDivElement>(null)
  const latest = useRef(session)
  // The script outlives renders, so it reads what changes under it through a ref.
  const live = useRef({ billing: billingSummary, apps: connections.apps, desktop, screens, imports })
  useEffect(() => { live.current = { billing: billingSummary, apps: connections.apps, desktop, screens, imports } })
  useEffect(() => { latest.current = session }, [session])

  /** Whether this is Overlay Desktop and its version can do all of these. Its bridge may still be answering after a reload. */
  const desktopCan = useCallback(async (...needs: Capability[]) => {
    if (!isDesktopShell()) return false
    for (let tries = 0; tries < 40 && !live.current.desktop; tries++) await sleep(150)
    return needs.every((need) => live.current.desktop?.info.capabilities.includes(need))
  }, [sleep])

  const keep = useCallback((result: OnboardingSessionResponse) => {
    if (result.session) latest.current = result.session
    onChange(result)
    // Setup can end in another tab or on another device; the app then opens instead.
    if (result.completed || !result.session) throw STOP
    return result.session
  }, [onChange])
  /** Moves the server on or back a step. A step that was saved although its reply was lost counts as done. */
  const move = useCallback(async (action: StepAction) => {
    const before = latest.current
    let result: OnboardingSessionResponse
    try {
      result = await requestOnboarding(before.workspaceId, { ...action, runId: before.runId, revision: before.revision } as OnboardingAction)
    } catch (failure) {
      const saved = await requestOnboarding(before.workspaceId).catch(() => null)
      if (!saved || (saved.session?.revision === before.revision && !saved.completed)) throw failure
      result = saved
    }
    return keep(result)
  }, [keep])
  /** Tries once, showing a failure under the conversation. */
  const attempt = useCallback(async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError(null)
    try { await work(); return true } catch (failure) {
      if (failure === STOP) throw failure
      setError(messageOf(failure))
      return false
    } finally { setBusy(false) }
  }, [])
  /** Tries until it works, with a button to try again. */
  const insist = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    const done: { value?: T } = {}
    while (!await attempt(async () => { done.value = await work() })) { await ask('retry'); setError(null) }
    return done.value as T
  }, [ask, attempt])

  const fly = useCallback(async ({ key, label, to }: typeof TOUR[number]) => {
    // What is inside More lands in its open menu, where the app has it.
    if (to === 'more') {
      setSidebar((now) => ({ ...now, lit: new Set(now.lit).add(to), tip: null, menu: [...now.menu, key] }))
      await sleep(50)
    }
    const slot = slots.current.get(key), icon = icons.current?.querySelector<SVGElement>(`[data-icon="${key}"] svg`)
    if (!reduce.current && slot && icon && stage.current && main.current && layer.current) await flyIcon({ icon, slot, stage: stage.current, main: main.current, layer: layer.current, label, sleep })
    setSidebar((now) => ({ ...now, lit: new Set(now.lit).add(key), tip: to === 'more' ? null : key }))
    setLanding(key)
    await sleep(600)
  }, [reduce, sleep])

  // The first task: a Work item, saved before anything is paid for and assigned when it starts.
  const prepareTask = useCallback(async (draft: string) => {
    let prepared = latest.current
    const save = async (action: { action: 'draft_task'; value: string } | { action: 'save_task'; taskId: string }) => {
      prepared = keep(await requestOnboarding(prepared.workspaceId, { ...action, runId: prepared.runId, revision: prepared.revision }))
    }
    if (prepared.taskDraft !== draft) await save({ action: 'draft_task', value: draft })
    if (!prepared.taskId) {
      const created = await overlayAppClient.work.create({ title: 'Your first task', scope: 'personal', context: [{ type: 'chat', id: prepared.conversationId, label: 'Getting started with Overlay' }] }, onboardingRequestInit(prepared, 'first-task'))
      if (!created.item?.id) throw new Error('Task creation could not be confirmed. Please retry.')
      await save({ action: 'save_task', taskId: created.item.id })
    }
    await overlayAppClient.work.update(prepared.taskId!, { title: draft.slice(0, 200), description: draft }, onboardingRequestInit(prepared, `edit-task-${prepared.revision}`))
  }, [keep])
  /** Checkout leaves the page; setup picks up at the plan when it returns. */
  const openCheckout = useCallback(async (planTier: PaidPlanTier) => {
    const { workspaceId } = latest.current
    if (!live.current.billing.initialized) await overlayAppClient.workspaces.initializeBilling(workspaceId)
    const { url } = await overlayAppClient.workspaces.createBillingCheckout(workspaceId, {
      planTier, planAmountCents: PLAN_TIER_MIN_AMOUNT_CENTS[planTier], topUpAmountCents: 800, autoTopUpEnabled: false, returnTo: 'onboarding', ...currentLegalAcceptancePayload(),
    })
    if (!url) throw new Error('Checkout could not be opened. Your task is saved.')
    trackOnboarding('onboarding_checkout_opened', { planTier })
    navigateToOnboardingCheckout(url)
  }, [])
  const sendInvites = useCallback(async (prepared: OnboardingSession) => {
    const emails = readInvites(prepared.workspaceId)
    if (!emails.length) return
    await Promise.allSettled(emails.map((email, position) => overlayAppClient.workspaces.invite(prepared.workspaceId, { email, role: 'member' }, onboardingRequestInit(prepared, `invitation-${position}`))))
    writeInvites(prepared.workspaceId, [])
  }, [])
  /** Ends setup on Work, with the first task running, or saved for later on Free. */
  const finish = useCallback(async (how: Ending) => {
    setEnding(true)
    const finished = await insist(async () => {
      const prepared = latest.current, taskId = prepared.taskId!
      if (how === 'start') {
        await overlayAppClient.work.update(taskId, { assigneePrincipalId: prepared.taskAgentPrincipalId ?? prepared.agentPrincipalId }, onboardingRequestInit(prepared, 'start-first-task'))
        await sendInvites(prepared)
        trackOnboarding('onboarding_task_started', { flow: 5, solo: false })
      }
      return requestOnboarding(prepared.workspaceId, { action: 'finish', runId: prepared.runId, revision: prepared.revision, taskId, ...(how === 'draft' ? { start: false as const } : {}) })
    })
    await clear()
    await say(`Let’s get started, ${latest.current.profile.name || 'friend'}!`)
    await sleep(1000)
    setGone(true)
    await sleep(420)
    onChange(finished)
  }, [clear, insist, onChange, say, sendInvites, sleep])

  /** One question: saves the answer and moves the server on. */
  const answered = useCallback(async (step: 'name' | 'about' | 'daily', value: string) => {
    reply(value)
    await insist(() => move({ action: 'answer', value }))
    trackOnboarding('onboarding_question_answered', { step, flow: 5 })
  }, [insist, move, reply])

  const scenes: Record<Screen, () => Promise<Ending | void>> = {
    name: async () => {
      setHero('hidden'); await sleep(300, true)
      setHero('big'); await sleep(1200, true)
      setHero('small'); await sleep(700, true)
      await say('Hi! I’m Overlay.')
      await say(<>I’m here to:<div className={styles.promise}><span>1</span>Take things off your plate</div><div className={styles.promise}><span>2</span>Make your work self-driving</div></>)
      await sleep(600)
      await say('What can I call you?')
      await answered('name', await ask('name'))
      await say(`Nice to meet you, ${latest.current.profile.name}!`)
      await sleep(700)
    },
    role: async () => {
      await clear()
      await say(`Help me learn more about you, ${latest.current.profile.name}.`)
      await say('What do you do?')
      await answered('about', await ask('role'))
    },
    uses: async () => {
      await say('And what do you want to use me for? Pick as many as you like.')
      await answered('daily', await ask('uses'))
      await say('Got it.')
      await sleep(600)
    },
    ai: async () => {
      await clear()
      await say('First, connect the AI you already use.')
      await say('Bring a plan like ChatGPT or Claude, or an API key. If you don’t have one, skip this.')
      const connected = await ask('ai')
      reply(connected.length ? `Connected ${listNames(connected)}` : 'Skip for now')
      await say(connected.length ? 'Great. That’s ready to use.' : 'No problem. You can connect one anytime in Settings → Providers.')
      await sleep(600)
    },
    memories: async () => {
      await clear()
      await say('What should I know about you?')
      await say('If you’ve used another AI, bring what it knows. The whole thing is fine, however long.')
      let entry = await ask('memories')
      let requestId = ''
      const save = async () => {
        if (entry) requestId = await addMemories(entry, memoryRequestId(latest.current, entry))
        await move({ action: 'advance', ...(entry ? { broughtMemories: true } : {}) })
      }
      while (!await attempt(save)) entry = await ask('memories', true)
      dropControl('memories')
      reply(entry ? 'Here’s what you should know' : 'Skip for now')
      if (entry) {
        // Reading a page takes a few seconds; a long history goes on in the background.
        let added = 0
        for (let tries = 0; tries < 16 && !added; tries++) {
          await sleep(500)
          const row = live.current.imports?.find((item) => item.requestId === requestId)
          if (row && (row.state === 'done' || row.state === 'full')) { added = row.added; break }
        }
        await say(added ? `Thanks. I’ll remember all of it: ${memoryCount(added)}. You can change them anytime in Settings.` : 'Thanks. I’m reading it now and I’ll remember it. You can change anything later in Settings.')
      } else await say('No problem. You can add memories anytime in Settings.')
      await sleep(600)
    },
    exports: async () => {
      await clear()
      await say('Want to bring your old chats too?')
      await say('Each app has to prepare a file first, so start it now and add it when it arrives.')
      const talk = exportsTalk(await ask('exports'))
      reply(talk.reply)
      for (const line of talk.lines) await say(line)
      await sleep(600)
    },
    import: async () => {
      if (!await desktopCan('localSetup')) return
      await clear()
      await say('I can also bring over the AI tools on this computer.')
      await say('Pick the chats and settings you want me to have.')
      const { chats, settings } = await ask('import')
      const brought = [chats ? plural(chats, 'chat') : '', settings ? 'settings' : ''].filter(Boolean)
      reply(brought.length ? `Import ${brought.join(' and ')}` : 'Skip for now')
      await say(brought.length ? 'Got them. We can pick up where you left off.' : 'No problem. You can do this anytime in Settings → Import.')
      await sleep(600)
    },
    computer: async () => {
      if (!await desktopCan('localComputer', 'agentHost')) return
      await clear()
      await say('Do you want me to work on this computer too?')
      await say('I only use what you allow. You can change it later in Settings.')
      const connected = await ask('computer')
      reply(connected ? 'This computer is connected' : 'Not now')
      await say(connected ? 'Perfect. I’ll ask before I do anything important here.' : 'No problem. You can connect it anytime in Settings → Desktop.')
      await sleep(600)
    },
    apps: async () => {
      await clear()
      await say('Last thing before I show you around.')
      await say('Connect your apps, and I’ll know what you’re working on.')
      await ask('apps')
      const { apps } = live.current
      const connectedTools = STORY_APPS.filter((slug) => apps instanceof Set && apps.has(slug))
      reply(connectedTools.length ? `Connected ${listNames(connectedTools.map((slug) => ONBOARDING_TOOL_LABELS[slug]))}` : 'Skip for now')
      await insist(() => move({ action: 'advance', connectedTools }))
      await say(connectedTools.length ? 'Thanks, that helps a lot.' : 'No problem. You can connect them anytime in Extensions.')
      await sleep(600)
    },
    tour: async () => {
      await clear()
      await say('Amazing! Let me take you through a tour of the app and tell you what I can do.')
      await ask('show')
      reply('Show me')
      await sleep(500); setSidebar((now) => ({ ...now, shown: true })); await sleep(900)
      await clear()
      await say('I’m your Chief of Staff.')
      await say(<>I can orchestrate many AI employees to tackle your most ambitious tasks.<div className={styles.crew}>{CREW.map(([shape, color], index) => <span key={shape} className={styles.pop} style={{ animationDelay: `${300 + index * 110}ms` }}><Creature shape={shape} color={color} size={30} label="" animated={false} /></span>)}</div></>)
      await sleep(900)
      for (const place of TOUR) { await say(place.line); await fly(place); await sleep(300) }
      await sleep(1200)
      await insist(() => move({ action: 'advance' }))
    },
    task: async () => {
      await clear()
      setSidebar((now) => ({ ...now, current: 'work', tip: null, menu: [] }))
      await say('Let’s get to work!')
      await say('Let’s create your first task and assign it to me.')
      let draft = await ask('task')
      while (!await attempt(() => prepareTask(draft))) draft = await ask('task', true)
      const slot = slots.current.get('work')
      if (!reduce.current && taskCard.current && slot && stage.current && layer.current) await flyCard({ card: taskCard.current, slot, stage: stage.current, layer: layer.current, sleep })
      dropControl('task')
      setSidebar((now) => ({ ...now, badge: true })); setLanding('work')
      const canRun = live.current.billing.executionAccess?.canExecute
      await say(canRun ? 'Saved on Work, and assigned to me.' : 'Saved on Work. I’ll pick it up as soon as you’re set up.')
      await sleep(900)
      if (canRun) return 'start'
    },
    plan: async () => {
      await clear()
      const { canManage, executionAccess: access } = live.current.billing
      // Setup reopened in a workspace that can already run tasks: there is nothing left to ask.
      if (access?.canExecute) return 'start'
      // A paid plan that's on its way, a workspace that needs attention or someone who can't pay: the payment controls handle it.
      const stuck = access?.state === 'payment_pending' || access?.state === 'budget_exhausted' || access?.state === 'billing_suspended'
      if (checkoutReturn || stuck || !canManage) {
        await say(checkoutReturn ? 'Welcome back! Let me check on your plan.' : canManage ? 'Before I start, your workspace needs attention.' : `${workspaceName} isn’t subscribed yet.`)
        return ask('payment')
      }
      await say('Do you work in a team, or by yourself?')
      const choice = await ask('plan')
      reply(choice === 'teams' ? 'Teams, with my team' : choice === 'free' ? 'Free, just me' : 'Personal, just me')
      if (choice === 'free') return 'draft'
      await say(choice === 'teams' ? 'Great. I’ll send the invites once your plan is ready.' : 'Perfect. Let’s set up your plan.')
      await sleep(400)
      await insist(() => openCheckout(choice))
      // The page usually leaves for checkout. The Chrome side panel and Overlay Desktop open it elsewhere, so this waits for it.
      await say(isDesktopShell() ? 'Finish checkout in your browser. I’ll be right here.' : 'Finish checkout in the new tab. I’ll be right here.')
      return ask('payment')
    },
  }

  /** Plays the conversation from one step to the end, replacing whatever was playing. */
  const play = async (from: Screen, problem: string | null = null) => {
    restart()
    setError(problem); setLanding(null)
    setHero(from === 'name' ? 'hidden' : 'small')
    setSidebar(sidebarAt(from))
    try {
      let at: Screen | undefined = from
      while (at) {
        setScreen(at)
        const how = await scenesRef.current[at]()
        if (how) return await finish(how)
        const order = live.current.screens
        const next: Screen | undefined = order[order.indexOf(at) + 1]
        // The server may be elsewhere, when setup also moved on in another tab.
        at = next && stepOf(next) !== latest.current.step ? resumeScreen(latest.current, order, false) : next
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
  useEffect(() => { if (landing) { const timer = window.setTimeout(() => setLanding(null), 520); return () => window.clearTimeout(timer) } }, [landing])

  const index = screens.indexOf(screen)
  /** Asks an earlier question again, with the answer it had. */
  const goTo = async (target: Screen) => {
    if (stepOf(target) === latest.current.step) return play(target)
    stop()
    setBusy(true)
    try {
      const { step } = await move({ action: 'back' })
      setBusy(false)
      void play(stepOf(target) === step ? target : lastScreen(live.current.screens, step))
    } catch (failure) {
      setBusy(false)
      if (failure !== STOP) void play(screen, messageOf(failure))
    }
  }

  const control = (kind: Control): ReactNode => {
    const { workspaceId } = session
    switch (kind) {
      case 'name': return <NameForm initial={session.profile.name || accountName} fromAccount={accountName} onAnswer={(value) => answer('name', value)} />
      case 'role': return <RoleForm saved={session.profile.about} onAnswer={(value) => answer('role', value)} />
      case 'uses': return <UsesForm choices={onboardingChoices({ ...session, step: 'daily' }).map((choice) => choice.label)} saved={session.profile.daily} onAnswer={(value) => answer('uses', value)} />
      case 'ai': return <StoryProviders workspaceId={workspaceId} workspaceName={workspaceName} onAnswer={(names) => answer('ai', names)} />
      case 'memories': return <div className={styles.panel}><OnboardingContext disabled={busy} onSave={(entry) => answer('memories', entry)} onSkip={() => answer('memories', null)} /></div>
      case 'exports': return <StoryExports workspaceId={workspaceId} onAnswer={(value) => answer('exports', value)} />
      case 'import': return <StoryAgentContext workspaceId={workspaceId} onAnswer={(value) => answer('import', value)} />
      case 'computer': return <StoryComputer workspaceId={workspaceId} onAnswer={(connected) => answer('computer', connected)} />
      case 'apps': return <StoryApps connections={connections} onAnswer={() => answer('apps', undefined)} />
      case 'show': return <Button variant="primary" size="sm" className={PILL} onClick={() => answer('show', undefined)}>Show me<ArrowRight className="size-3.5" /></Button>
      case 'retry': return <Button variant="secondary" size="sm" className={PILL} onClick={() => answer('retry', undefined)}>Try again</Button>
      case 'task': return <TaskForm initial={session.taskDraft ?? ''} suggestions={session.suggestions} busy={busy} card={taskCard} onAnswer={(value) => answer('task', value)} />
      case 'plan': return <StoryPlans plan={plan} onPlan={setPlan} busy={busy} onContinue={(emails) => { writeInvites(workspaceId, plan === 'teams' ? emails : []); answer('plan', plan) }} />
      case 'payment': return <div className={styles.panel}><OnboardingPaymentState
        workspaceId={workspaceId} workspaceName={workspaceName} personal={personal}
        billingContactName={session.workspaceContext?.billingContactName} showReply={false} summary={billingSummary}
        title={session.taskDraft ?? ''} disabled={busy}
        onPrepare={async () => session}
        onStart={async () => answer('payment', 'start')}
        onFinishSetup={async () => answer('payment', 'draft')}
        onEdit={() => void goTo('task')}
      /></div>
    }
  }

  return (
    <div ref={stage} className={styles.stage} data-rail={sidebar.shown} data-menu={sidebar.menu.length > 0} data-gone={gone}>
      <StoryRail sidebar={sidebar} landing={landing} slots={slots} initial={(session.profile.name || accountName || '?').slice(0, 1).toUpperCase()} />
      <div ref={main} className={styles.main}>
        {index > 0 && !ending ? <Button variant="ghost" size="icon" className={styles.back} aria-label="Back" disabled={busy} onClick={() => void goTo(screens[index - 1]!)}><ArrowLeft size={17} /></Button> : null}
        {ending ? null : <Button variant="ghost" size="sm" className={styles.skip} disabled={busy} onClick={onSkip}>Skip setup</Button>}
        <div ref={scroller} className={styles.scroll}>
          <div className={styles.column} data-leaving={leaving} aria-live="polite">
            <div className={styles.hero} data-size={hero}><OverlayMark size={112} motion="look" /></div>
            {items.map((item) => item.kind === 'typing'
              ? <div key={item.id} className={`${styles.bubble} ${styles.overlay} ${styles.typing}`} role="img" aria-label="Overlay is typing"><i /><i /><i /></div>
              : item.kind === 'control'
                ? <div key={item.id} ref={holdFocus} tabIndex={-1} data-control className={styles.control}>{control(item.control)}</div>
                : <div key={item.id} data-said={item.kind} className={`${styles.bubble} ${item.kind === 'user' ? styles.user : styles.overlay}`}>{item.body}</div>)}
            {error ? <p role="alert" className={styles.problem}>{error}</p> : null}
          </div>
        </div>
      </div>
      <div ref={icons} hidden>{TOUR.map(({ key, Icon }) => <span key={key} data-icon={key}><Icon size={36} /></span>)}</div>
      <div ref={layer} className={styles.layer} aria-hidden />
    </div>
  )
}

/** Answering removes what had the keyboard's focus, so the next control takes it, unless a field in it already did. */
function holdFocus(node: HTMLDivElement | null) {
  if (node && (!document.activeElement || document.activeElement === document.body)) node.focus({ preventScroll: true })
}
