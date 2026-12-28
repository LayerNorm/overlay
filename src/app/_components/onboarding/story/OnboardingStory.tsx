'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp, Check, Loader2 } from 'lucide-react'
import { cn } from '@overlay/ui'
import { Button, Input, Textarea } from '@overlay/ui/primitives'
import type { Capability } from '@overlay/desktop-bridge'
import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { isDesktopShell } from '@/components/desktop/desktop-bridge-loader'
import { Stage, StageButton, StageScreen, stageField } from '@/components/stage/Stage'
import { useAuth } from '@/contexts/AuthContext'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { PLAN_TIER_MIN_AMOUNT_CENTS, type PaidPlanTier } from '@/shared/billing/billing-pricing'
import { currentLegalAcceptancePayload } from '@/shared/legal/legal-documents'
import { ONBOARDING_ROLES, onboardingChoices, type OnboardingAction, type OnboardingSession, type OnboardingSessionResponse } from '@/shared/onboarding/session'
import { onboardingRequestInit, requestOnboarding } from '../onboarding-client'
import { OnboardingPaymentState } from '../OnboardingPayment'
import { useOnboardingConnections } from '../OnboardingTools'
import { navigateToOnboardingCheckout } from '../checkout-navigation'
import { trackOnboarding } from '../onboarding-analytics'
import { firstName as nameToUse } from '@/shared/workspaces/default-name'
import { firstScreen, lastScreen, PLACES, readInvites, resumeScreen, screensFor, stepOf, STORY_APPS, writeInvites, type Plan, type Screen } from './story-content'
import { StoryApps, StoryMemories, StoryPlans } from './StoryControls'
import { StoryComputer } from './StoryDesktop'
import { StoryAgentContext, StoryExports } from './StoryImports'
import { StoryProviders, StoryRow } from './StoryProviders'
import { saveContext } from './story-memories'
import styles from './story.module.css'

/**
 * New accounts' onboarding: Overlay asks one question per screen, then shows where things are and takes a first task
 * (internal/plans/ONBOARDING_STORY_PLAN.md). The server keeps the steps, the answers and the transcript.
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
  | { action: 'advance'; memoryIds?: string[]; connectedTools?: typeof STORY_APPS }

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))
const isCheckoutReturn = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('onboarding_billing')

/** The screens this device shows. The desktop app's bridge may still be answering, so its own stay until it has. */
function useScreens() {
  const desktop = useDesktopBridge()
  const can = (...needs: Capability[]) => isDesktopShell() && (!desktop || needs.every((need) => desktop.info.capabilities.includes(need)))
  return { screens: screensFor({ import: can('localSetup'), computer: can('localComputer', 'agentHost') }), bridgeReady: Boolean(desktop) }
}

/** Runs one thing at a time, and shows what went wrong on the screen it happened on. */
function useAttempt() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const attempt = useCallback(async (work: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true); setError(null)
    try { await work() } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Something went wrong. Your progress is saved.')
    } finally { running.current = false; setBusy(false) }
  }, [])
  return { busy, error, attempt, clearError: useCallback(() => setError(null), []) }
}

export function OnboardingStory({ session, billingSummary, workspaceName, personal, onChange, onSkip }: Props) {
  const { user } = useAuth()
  const { screens, bridgeReady } = useScreens()
  const [checkoutReturn] = useState(isCheckoutReturn)
  const [chosen, setChosen] = useState<Screen>(() => resumeScreen(session, screens, checkoutReturn))
  // The desktop app turned out not to have this one.
  const screen = screens.includes(chosen) ? chosen : 'apps'
  const { busy, error, attempt, clearError } = useAttempt()
  const [ending, setEnding] = useState<'start' | 'draft' | null>(null)
  const [awaitingCheckout, setAwaitingCheckout] = useState(false)
  const [gone, setGone] = useState(false)
  const [plan, setPlan] = useState<Plan>(personal ? 'personal' : 'teams')
  const connections = useOnboardingConnections(session, { allApps: true })
  const latest = useRef(session)
  useEffect(() => { latest.current = session }, [session])
  const access = billingSummary.executionAccess

  const show = (next: Screen) => { clearError(); setChosen(next) }
  const keep = (result: OnboardingSessionResponse) => {
    if (result.session) latest.current = result.session
    onChange(result)
    return result
  }
  /** Moves the server on or back a step. A step that was saved although its reply was lost counts as done. */
  const move = async (action: StepAction) => {
    const before = latest.current
    let result: OnboardingSessionResponse
    try {
      result = await requestOnboarding(before.workspaceId, { ...action, runId: before.runId, revision: before.revision } as OnboardingAction)
    } catch (failure) {
      const saved = await requestOnboarding(before.workspaceId).catch(() => null)
      if (!saved || (saved.session?.revision === before.revision && !saved.completed)) throw failure
      result = saved
    }
    keep(result)
    // Setup can end in another tab or on another device; the app then opens instead.
    if (result.completed || !result.session) return
    const { step } = result.session
    show(action.action === 'back' ? lastScreen(screens, step) : firstScreen(screens, step))
  }
  const answer = (step: 'name' | 'about' | 'daily', value: string) => void attempt(async () => {
    await move({ action: 'answer', value })
    trackOnboarding('onboarding_question_answered', { step, flow: 5 })
  })
  const index = screens.indexOf(screen)
  const goBack = () => {
    const previous = screens[index - 1]
    if (!previous) return
    if (stepOf(previous) === stepOf(screen)) { setAwaitingCheckout(false); show(previous) } else void attempt(() => move({ action: 'back' }))
  }
  const goOn = () => show(screens[index + 1]!)

  // The first task: a Work item, saved before anything is paid for and assigned when it starts.
  const prepareTask = async (draft: string) => {
    let prepared = latest.current
    const save = async (action: { action: 'draft_task'; value: string } | { action: 'save_task'; taskId: string }) => {
      prepared = keep(await requestOnboarding(prepared.workspaceId, { ...action, runId: prepared.runId, revision: prepared.revision })).session!
    }
    if (prepared.taskDraft !== draft) await save({ action: 'draft_task', value: draft })
    if (!prepared.taskId) {
      const created = await overlayAppClient.work.create({ title: 'Your first task', scope: 'personal', context: [{ type: 'chat', id: prepared.conversationId, label: 'Getting started with Overlay' }] }, onboardingRequestInit(prepared, 'first-task'))
      if (!created.item?.id) throw new Error('Task creation could not be confirmed. Please retry.')
      await save({ action: 'save_task', taskId: created.item.id })
    }
    await overlayAppClient.work.update(prepared.taskId!, { title: draft.slice(0, 200), description: draft }, onboardingRequestInit(prepared, `edit-task-${prepared.revision}`))
  }
  const sendInvites = async (prepared: OnboardingSession) => {
    const emails = readInvites(prepared.workspaceId)
    if (!emails.length) return
    await Promise.allSettled(emails.map((email, position) => overlayAppClient.workspaces.invite(prepared.workspaceId, { email, role: 'member' }, onboardingRequestInit(prepared, `invitation-${position}`))))
    writeInvites(prepared.workspaceId, [])
  }
  /** Ends setup on Work, with the first task running, or saved for later on Free. */
  const finish = async (how: 'start' | 'draft') => {
    setEnding(how)
    const prepared = latest.current, taskId = prepared.taskId!
    if (how === 'start') {
      await overlayAppClient.work.update(taskId, { assigneePrincipalId: prepared.taskAgentPrincipalId ?? prepared.agentPrincipalId }, onboardingRequestInit(prepared, 'start-first-task'))
      await sendInvites(prepared)
      trackOnboarding('onboarding_task_started', { flow: 5, solo: false })
    }
    const finished = await requestOnboarding(prepared.workspaceId, { action: 'finish', runId: prepared.runId, revision: prepared.revision, taskId, ...(how === 'draft' ? { start: false as const } : {}) })
    setGone(true)
    await sleep(420)
    onChange(finished)
  }
  const saveTask = (draft: string) => void attempt(async () => {
    await prepareTask(draft)
    if (access?.canExecute) await finish('start')
    else show('plan')
  })
  const choosePlan = (emails: string[]) => void attempt(async () => {
    writeInvites(latest.current.workspaceId, emails)
    if (plan === 'free') return finish('draft')
    await openCheckout(plan)
  })
  /** Checkout leaves the page; setup picks up at the plan when it returns. */
  const openCheckout = async (planTier: PaidPlanTier) => {
    const { workspaceId } = latest.current
    if (!billingSummary.initialized) await overlayAppClient.workspaces.initializeBilling(workspaceId)
    const { url } = await overlayAppClient.workspaces.createBillingCheckout(workspaceId, {
      planTier, planAmountCents: PLAN_TIER_MIN_AMOUNT_CENTS[planTier], topUpAmountCents: 800, autoTopUpEnabled: false, returnTo: 'onboarding', ...currentLegalAcceptancePayload(),
    })
    if (!url) throw new Error('Checkout could not be opened. Your task is saved.')
    trackOnboarding('onboarding_checkout_opened', { planTier })
    navigateToOnboardingCheckout(url)
    // The Chrome side panel and Overlay Desktop open checkout elsewhere, so this page waits for it.
    setAwaitingCheckout(true)
  }

  // Setup reopened at the plan of a workspace that can already run tasks: there is nothing left to ask.
  const resumed = useRef(false)
  useEffect(() => {
    if (resumed.current) return
    resumed.current = true
    if (screen === 'plan' && access?.canExecute) void attempt(() => finish('start'))
  })

  const name = session.profile.name
  const planStep = () => {
    // A paid plan that's on its way, a workspace that needs attention or someone who can't pay: the payment controls handle it.
    const stuck = access?.state === 'payment_pending' || access?.state === 'budget_exhausted' || access?.state === 'billing_suspended'
    if (!checkoutReturn && !awaitingCheckout && !stuck && billingSummary.canManage) return <StageScreen key="plan" title="Just you, or a team?" subtitle="You can change this anytime." wide error={error}>
      <StoryPlans plan={plan} onPlan={setPlan} busy={busy} onContinue={choosePlan} />
    </StageScreen>
    const title = awaitingCheckout ? isDesktopShell() ? 'Finish in your browser' : 'Finish in the new tab'
      : checkoutReturn ? 'Welcome back' : billingSummary.canManage ? 'Your workspace needs attention' : `${workspaceName} isn’t subscribed yet`
    return <StageScreen key="payment" title={title} subtitle={awaitingCheckout ? 'I’ll be right here.' : undefined} wide error={error}>
      <div className="text-left"><OnboardingPaymentState
        workspaceId={session.workspaceId} workspaceName={workspaceName} personal={personal}
        billingContactName={session.workspaceContext?.billingContactName} showReply={false} summary={billingSummary}
        title={session.taskDraft ?? ''} disabled={busy}
        onPrepare={async () => session}
        onStart={() => attempt(() => finish('start'))}
        onFinishSetup={() => attempt(() => finish('draft'))}
        onEdit={goBack}
      /></div>
    </StageScreen>
  }
  const content = () => {
    if (ending) return <StageScreen key="ending" title={name ? `Let’s get started, ${name}` : 'Let’s get started'} subtitle={ending === 'start' ? 'I’m on your first task.' : 'Your first task is saved on Work.'} error={error}>
      {error ? <StageButton disabled={busy} onClick={() => void attempt(() => finish(ending))}>Try again</StageButton> : <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground motion-reduce:animate-none" aria-label="Opening Work" />}
    </StageScreen>
    switch (screen) {
      case 'name': return <StageScreen key="name" title="Hi, I’m Overlay" subtitle="I take work off your plate and get it done. What should I call you?" error={error}>
        <NameForm initial={name || nameToUse(user?.firstName) || ''} busy={busy} onAnswer={(value) => answer('name', value)} />
      </StageScreen>
      case 'role': return <StageScreen key="role" title={`Nice to meet you, ${name}`} subtitle="What do you do?" wide error={error}>
        <div className={styles.chips}>
          {/* overlay:button-style: Toggles with a selected state, like the other onboarding choices. */}
          {ONBOARDING_ROLES.map((role) => <Button key={role} variant="ghost" className={styles.chip} aria-pressed={session.profile.about === role} disabled={busy} onClick={() => answer('about', role)}>{role}</Button>)}
        </div>
      </StageScreen>
      case 'uses': return <StageScreen key="uses" title="What should I help with?" subtitle="Pick as many as you like." wide error={error}>
        <UsesForm choices={onboardingChoices({ ...session, step: 'daily' }).map((choice) => choice.label)} saved={session.profile.daily} busy={busy} onAnswer={(value) => answer('daily', value)} />
      </StageScreen>
      case 'ai': return <StageScreen key="ai" title="Bring the AI you already pay for" subtitle="I’ll run on it, so you don’t pay twice." wide>
        <StoryProviders workspaceId={session.workspaceId} workspaceName={workspaceName} onAnswer={goOn} />
      </StageScreen>
      case 'memories': return <StageScreen key="memories" title="What do your other assistants know?" subtitle="Ask ChatGPT or Claude for a summary of you, then paste it here. I won’t start from zero." error={error}>
        <StoryMemories busy={busy} onAnswer={(text) => void attempt(async () => {
          const memoryIds = text ? await saveContext(latest.current, text) : undefined
          await move({ action: 'advance', ...(memoryIds ? { memoryIds } : {}) })
        })} />
      </StageScreen>
      case 'exports': return <StoryExports key="exports" workspaceId={session.workspaceId} onAnswer={goOn} />
      case 'import': return bridgeReady ? <StoryAgentContext key="import" workspaceId={session.workspaceId} onAnswer={goOn} /> : <Waiting onSkip={goOn} />
      case 'computer': return bridgeReady ? <StageScreen key="computer" title="Can I work on this computer?" subtitle="I only use what you allow, and I ask before anything important." wide>
        <StoryComputer workspaceId={session.workspaceId} onAnswer={goOn} />
      </StageScreen> : <Waiting onSkip={goOn} />
      case 'apps': return <StageScreen key="apps" title="Connect your apps" subtitle="Then I’ll know what you’re working on." wide error={error}>
        <StoryApps connections={connections} busy={busy} onAnswer={() => void attempt(() => move({ action: 'advance', connectedTools: STORY_APPS.filter((slug) => connections.apps instanceof Set && connections.apps.has(slug)) }))} />
      </StageScreen>
      case 'tour': return <StageScreen key="tour" title="Here’s where everything lives" wide error={error}>
        <div className={cn(styles.list, styles.places)}>
          {PLACES.map(({ key, label, line, Icon }, position) => <StoryRow key={key} lit={position < lit} icon={<Icon size={18} aria-hidden />} title={label} detail={line} />)}
        </div>
        <StageButton variant="primary" disabled={busy} onClick={() => void attempt(() => move({ action: 'advance' }))}>Continue</StageButton>
      </StageScreen>
      case 'task': return <StageScreen key="task" title="What should I do first?" subtitle="Give me something real. I’ll start right away." wide error={error}>
        <TaskForm initial={session.taskDraft ?? ''} suggestions={session.suggestions} busy={busy} onAnswer={saveTask} />
      </StageScreen>
      case 'plan': return planStep()
    }
  }

  const touring = index >= screens.indexOf('tour')
  const lit = useLitPlaces(screen === 'tour', index > screens.indexOf('tour') || ending !== null)
  return (
    <div className={styles.stage} data-rail={touring} data-gone={gone}>
      <nav className={styles.rail} aria-hidden>
        <span><OverlayMark size={24} label="" /></span>
        {PLACES.map(({ key, Icon }, position) => <span key={key} className={styles.place} data-lit={position < lit}><Icon size={18} /></span>)}
      </nav>
      <Stage onBack={index > 0 && !ending ? goBack : undefined} backDisabled={busy} progress={{ step: index, of: screens.length }}
        end={ending ? null : <Button variant="ghost" size="sm" className="rounded-full text-[13px]" disabled={busy} onClick={onSkip}>Skip setup</Button>}>
        {content()}
      </Stage>
    </div>
  )
}

/** The places light up one after another on the tour, in the list and in the rail. */
function useLitPlaces(touring: boolean, seen: boolean): number {
  const [lit, setLit] = useState(0)
  useEffect(() => {
    if (!touring) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timers = PLACES.map((_, position) => window.setTimeout(() => setLit(position + 1), reduce ? 0 : 770 + position * 420))
    return () => { timers.forEach(clearTimeout); setLit(0) }
  }, [touring])
  return seen ? PLACES.length : lit
}

/** The desktop app has not said yet what it can do. */
function Waiting({ onSkip }: { onSkip(): void }) {
  return <StageScreen title="One moment" subtitle="I’m checking what this computer can do.">
    <StageButton onClick={onSkip}>Skip for now</StageButton>
  </StageScreen>
}

function NameForm({ initial, busy, onAnswer }: { initial: string; busy: boolean; onAnswer(name: string): void }) {
  const [name, setName] = useState(initial)
  return <form onSubmit={(event) => { event.preventDefault(); if (name.trim()) onAnswer(name.trim()) }}>
    <Input value={name} onChange={(event) => setName(event.target.value.slice(0, 80))} aria-label="Your name" autoComplete="given-name" autoFocus placeholder="Your name" className={cn(stageField, 'text-center text-[17px]')} />
    <StageButton type="submit" variant="primary" disabled={busy || !name.trim()}>Continue</StageButton>
  </form>
}

function UsesForm({ choices, saved, busy, onAnswer }: { choices: string[]; saved: string; busy: boolean; onAnswer(value: string): void }) {
  const [uses, setUses] = useState<string[]>(() => choices.filter((label) => saved.includes(label)))
  const toggle = (label: string) => setUses((list) => (list.includes(label) ? list.filter((item) => item !== label) : [...list, label]))
  return <>
    <div className={styles.chips}>
      {/* overlay:button-style: Toggles with a selected state, like the other onboarding choices. */}
      {choices.map((label) => <Button key={label} variant="ghost" className={styles.chip} aria-pressed={uses.includes(label)} disabled={busy} onClick={() => toggle(label)}>
        {uses.includes(label) ? <Check className="size-[15px]" aria-hidden /> : null}{label}
      </Button>)}
    </div>
    <div className={styles.narrow}><StageButton variant="primary" disabled={busy || !uses.length} onClick={() => onAnswer(uses.join(', '))}>Continue</StageButton></div>
  </>
}

function TaskForm({ initial, suggestions, busy, onAnswer }: { initial: string; suggestions: string[]; busy: boolean; onAnswer(task: string): void }) {
  const [task, setTask] = useState(initial)
  const field = useRef<HTMLTextAreaElement>(null)
  const send = () => { if (task.trim() && !busy) onAnswer(task.trim()) }
  return <>
    <div className={styles.task}>
      <Textarea ref={field} value={task} onChange={(event) => setTask(event.target.value.slice(0, 3000))} aria-label="First task" placeholder="Describe a task" autoFocus
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} />
      <div className={styles.taskBar}>
        <OverlayMark size={18} label="" />Overlay<span className="flex-1" />
        <Button variant="primary" size="icon" className="rounded-full" aria-label="Create task" disabled={busy || !task.trim()} onClick={send}>
          {busy ? <Loader2 size={17} className="animate-spin motion-reduce:animate-none" /> : <ArrowUp size={17} />}
        </Button>
      </div>
    </div>
    {suggestions.map((suggestion) => <Button key={suggestion} variant="ghost" className={styles.suggestion} disabled={busy} onClick={() => { setTask(suggestion); field.current?.focus() }}>{suggestion}</Button>)}
  </>
}
