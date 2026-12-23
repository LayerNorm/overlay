'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, ArrowUp, Check, Loader2 } from 'lucide-react'
import { Button, Input } from '@overlay/ui/primitives'
import type { Capability } from '@overlay/desktop-bridge'
import type { WorkspaceBillingSummaryResponse } from '@overlay/workspace-contracts'
import { OverlayMark } from '@/components/brand/OverlayMark'
import { useDesktopBridge } from '@/components/desktop/DesktopProvider'
import { isDesktopShell } from '@/components/desktop/desktop-bridge-loader'
import { Creature } from '@/components/orb/Creature'
import { useAuth } from '@/contexts/AuthContext'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { PLAN_TIER_MIN_AMOUNT_CENTS } from '@/shared/billing/billing-pricing'
import { currentLegalAcceptancePayload } from '@/shared/legal/legal-documents'
import { ONBOARDING_ROLES, ONBOARDING_TOOL_LABELS, onboardingChoices, type OnboardingAction, type OnboardingSession, type OnboardingSessionResponse } from '@/shared/onboarding/session'
import { onboardingRequestInit, requestOnboarding } from '../onboarding-client'
import { OnboardingPaymentState } from '../OnboardingPayment'
import { OnboardingContext } from '../OnboardingContext'
import { useOnboardingConnections } from '../OnboardingTools'
import { navigateToOnboardingCheckout } from '../checkout-navigation'
import { trackOnboarding } from '../onboarding-analytics'
import { CHAPTERS, chapterFor, CREW, RAIL, reached, readInvites, STOP, STORY_APPS, writeInvites, type Chapter, type Control, type Ending, type Item, type Plan, type RailKey, type Waiting } from './story-content'
import { StoryApps, StoryPlans } from './StoryControls'
import { StoryAgentContext, StoryComputer } from './StoryDesktop'
import { StoryProviders } from './StoryProviders'
import { flyCard, flyIcon, showTip } from './story-flights'
import { saveContext } from './story-memories'
import styles from './story.module.css'

/**
 * New accounts' onboarding: Overlay tells a story and builds the app around the person as it goes
 * (internal/plans/ONBOARDING_STORY_PLAN.md). The server keeps the steps and the transcript; this keeps the motion.
 */

type Props = {
  session: OnboardingSession
  billingSummary: WorkspaceBillingSummaryResponse
  workspaceName: string
  personal: boolean
  onChange(result: OnboardingSessionResponse): void
  onSkip(): void
}

export function OnboardingStory({ session, billingSummary, workspaceName, personal, onChange, onSkip }: Props) {
  const { user } = useAuth()
  const firstName = user?.firstName?.trim() ?? ''
  // The sidebar starts as it was when the saved session left off.
  const [initial] = useState(() => chapterFor(session, typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('onboarding_billing')))
  const [items, setItems] = useState<Item[]>([])
  const [hero, setHero] = useState<'hidden' | 'big' | 'small'>(initial === 'hello' ? 'hidden' : 'small')
  const [rail, setRail] = useState(reached(initial, 'tour'))
  const [lit, setLit] = useState<Set<RailKey>>(() => new Set(reached(initial, 'task') ? RAIL.map((item) => item.key) : []))
  const [landing, setLanding] = useState<RailKey | null>(null)
  const [current, setCurrent] = useState<RailKey | null>(reached(initial, 'task') ? 'work' : null)
  const [badge, setBadge] = useState(reached(initial, 'plan'))
  const [gone, setGone] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState(session.profile.name || firstName)
  const [role, setRole] = useState('')
  const [uses, setUses] = useState<Set<string>>(new Set())
  const [task, setTask] = useState(session.taskDraft ?? '')
  const [plan, setPlan] = useState<Plan>(personal ? 'personal' : 'teams')
  const [invites, setInvites] = useState('')
  const [accepted, setAccepted] = useState(false)
  const connections = useOnboardingConnections(session, { allApps: true })
  const desktop = useDesktopBridge()

  const stage = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const slots = useRef(new Map<RailKey, HTMLSpanElement>())
  const taskCard = useRef<HTMLDivElement>(null)
  const run = useRef(0)
  const nextId = useRef(0)
  const waiting = useRef<Waiting | null>(null)
  const latest = useRef(session)
  const reduce = useRef(false)
  // The script outlives renders, so it reads what changes under it (billing, connected apps) through refs.
  const billing = useRef(billingSummary)
  const apps = useRef(connections.apps)
  const bridge = useRef(desktop)
  useEffect(() => { billing.current = billingSummary; apps.current = connections.apps; bridge.current = desktop })

  const sleep = useCallback((ms: number) => {
    const id = run.current
    return new Promise<void>((resolve, reject) => window.setTimeout(() => (id === run.current ? resolve() : reject(STOP)), reduce.current ? Math.min(ms, 60) : ms))
  }, [])
  /** Whether this is Overlay Desktop and its version can do all of these. Its bridge may still be answering after a reload. */
  const desktopCan = useCallback(async (...needs: Capability[]) => {
    if (!isDesktopShell()) return false
    for (let tries = 0; tries < 40 && !bridge.current; tries++) await sleep(150)
    return needs.every((need) => bridge.current?.info.capabilities.includes(need))
  }, [sleep])
  const scrollDown = useCallback(() => requestAnimationFrame(() => {
    const node = scroller.current
    node?.scrollTo({ top: node.scrollHeight, behavior: reduce.current ? 'auto' : 'smooth' })
  }), [])
  const put = useCallback((item: Omit<Item, 'id'>) => {
    const id = ++nextId.current
    setItems((list) => [...list, { ...item, id }])
    scrollDown()
    return id
  }, [scrollDown])
  const drop = useCallback((id: number) => setItems((list) => list.filter((item) => item.id !== id)), [])
  const say = useCallback(async (body: ReactNode, wide = false, length = 40) => {
    const typing = put({ kind: 'typing' })
    await sleep(480 + Math.min(length * 9, 640))
    drop(typing)
    put({ kind: 'overlay', body, wide })
    await sleep(420)
  }, [drop, put, sleep])
  const reply = useCallback((text: string) => { put({ kind: 'user', body: text }) }, [put])
  const clear = useCallback(async () => {
    setLeaving(true)
    await sleep(300)
    setItems([]); setLeaving(false)
  }, [sleep])
  /** Shows a control and waits for the person to answer it. */
  const ask = useCallback((control: Control, again = false) => {
    // Asking `again` waits on the control that is still on screen, so what was typed into it stays.
    const id = again ? 0 : put({ kind: 'control', control, wide: control !== 'show' && control !== 'retry' })
    return new Promise<string>((resolve, reject) => {
      // The task card stays until it has flown into Work, and pasted context until it is saved.
      waiting.current = { control, run: run.current, resolve: (value) => { if (control !== 'task' && control !== 'memories') drop(id); resolve(value) }, reject }
    })
  }, [drop, put])
  const answerWith = (control: Control, value: string) => {
    const pending = waiting.current
    if (!pending || pending.control !== control || pending.run !== run.current) return
    waiting.current = null
    pending.resolve(value)
  }

  /** One server action. A failure says so and offers to try again; the script then repeats the action. */
  const request = useCallback(async (action: OnboardingAction | (() => Promise<OnboardingSessionResponse>), report = true): Promise<OnboardingSessionResponse> => {
    for (;;) {
      setBusy(true); setError(null)
      try {
        const next = typeof action === 'function' ? await action() : await requestOnboarding(latest.current.workspaceId, action)
        if (next.session) latest.current = next.session
        // Setup ended elsewhere (another tab or device): there is no session left to continue, so the app opens.
        if (next.completed && !next.session) { onChange(next); throw STOP }
        if (report && !next.completed) onChange(next)
        return next
      } catch (failure) {
        if (failure === STOP) throw failure
        setError(failure instanceof Error ? failure.message : 'Something went wrong. Your progress is saved.')
        try { const fresh = await requestOnboarding(latest.current.workspaceId); if (fresh.session) latest.current = fresh.session } catch { /* Retry with what we have. */ }
      } finally { setBusy(false) }
      await ask('retry')
      setError(null)
      if (typeof action !== 'function') action = { ...action, revision: latest.current.revision } as OnboardingAction
    }
  }, [ask, onChange])

  const fly = useCallback(async (key: RailKey) => {
    const slot = slots.current.get(key), stageNode = stage.current, mainNode = main.current, layerNode = layer.current
    const { label } = RAIL.find((item) => item.key === key)!
    if (!reduce.current && slot && stageNode && mainNode && layerNode) await flyIcon({ slot, stage: stageNode, main: mainNode, layer: layerNode, label, sleep })
    setLit((set) => new Set(set).add(key))
    setLanding(key)
    if (slot && stageNode && layerNode) showTip({ slot, stage: stageNode, layer: layerNode, label })
    await sleep(600)
  }, [sleep])
  /** The task card shrinks into Work. */
  const flyAway = useCallback(async () => {
    const card = taskCard.current, slot = slots.current.get('work'), stageNode = stage.current, layerNode = layer.current
    if (!reduce.current && card && slot && stageNode && layerNode) await flyCard({ card, slot, stage: stageNode, layer: layerNode, sleep })
  }, [sleep])

  // The first task: a Work item assigned at start, saved before anything is paid for.
  const prepareTask = useCallback(async (draft: string) => {
    let prepared = latest.current
    if (prepared.taskDraft !== draft) {
      const next = await request({ action: 'draft_task', runId: prepared.runId, revision: prepared.revision, value: draft })
      prepared = next.session!
    }
    if (!prepared.taskId) {
      const created = await overlayAppClient.work.create({ title: 'Your first task', scope: 'personal', context: [{ type: 'chat', id: prepared.conversationId, label: 'Getting started with Overlay' }] }, onboardingRequestInit(prepared, 'first-task'))
      if (!created.item?.id) throw new Error('Task creation could not be confirmed. Please retry.')
      const next = await request({ action: 'save_task', runId: prepared.runId, revision: prepared.revision, taskId: created.item.id })
      prepared = next.session!
    }
    await overlayAppClient.work.update(prepared.taskId!, { title: draft.slice(0, 200), description: draft }, onboardingRequestInit(prepared, `edit-task-${prepared.revision}`))
    return prepared
  }, [request])
  const saveMemories = useCallback(async (text: string) => {
    const current = latest.current
    const memoryIds = text ? await saveContext(current, text) : undefined
    const next = await requestOnboarding(current.workspaceId, { action: 'advance', runId: current.runId, revision: current.revision, ...(memoryIds ? { memoryIds } : {}) })
    if (next.session) latest.current = next.session
    onChange(next)
    if (next.completed) throw STOP
  }, [onChange])
  const sendInvites = useCallback(async (prepared: OnboardingSession) => {
    const emails = readInvites(prepared.workspaceId)
    if (!emails.length) return
    await Promise.allSettled(emails.map((email, index) => overlayAppClient.workspaces.invite(prepared.workspaceId, { email, role: 'member' }, onboardingRequestInit(prepared, `invitation-${index}`))))
    writeInvites(prepared.workspaceId, [])
  }, [])
  const startTask = useCallback(async () => {
    const prepared = latest.current
    await overlayAppClient.work.update(prepared.taskId!, { assigneePrincipalId: prepared.taskAgentPrincipalId ?? prepared.agentPrincipalId }, onboardingRequestInit(prepared, 'start-first-task'))
    await sendInvites(prepared)
    trackOnboarding('onboarding_task_started', { flow: 5, solo: false })
    return requestOnboarding(prepared.workspaceId, { action: 'finish', runId: prepared.runId, revision: prepared.revision, taskId: prepared.taskId! })
  }, [sendInvites])

  const finale = useCallback(async (finished: OnboardingSessionResponse) => {
    await clear()
    await say(`Let’s get started, ${latest.current.profile.name || 'friend'}!`)
    await sleep(1000)
    setGone(true)
    await sleep(420)
    onChange(finished)
  }, [clear, onChange, say, sleep])

  const play = useCallback(async (from: Chapter | Ending) => {
    const chapters: Record<Chapter, () => Promise<Ending | void>> = {
      hello: async () => {
        setHero('hidden'); await sleep(300)
        setHero('big'); await sleep(1200)
        setHero('small'); await sleep(700)
        await say('Hi! I’m Overlay.')
        await say(<>I’m here to:<div className={styles.promise}><span>1</span>Take things off your plate</div><div className={styles.promise}><span>2</span>Make your work self-driving</div></>, false, 60)
        await sleep(600)
        await say('What can I call you?')
        const value = await ask('name')
        reply(value)
        const next = await request({ action: 'answer', runId: latest.current.runId, revision: latest.current.revision, value })
        trackOnboarding('onboarding_question_answered', { step: 'name', flow: 5 })
        await say(`Nice to meet you, ${next.session?.profile.name ?? value}!`)
        await sleep(700)
      },
      about: async () => {
        await clear()
        await say(`Help me learn more about you, ${latest.current.profile.name}.`)
        if (latest.current.step === 'about') {
          await say('What do you do?')
          const value = await ask('role')
          reply(value)
          await request({ action: 'answer', runId: latest.current.runId, revision: latest.current.revision, value })
        }
        await say('And what do you want to use me for? Pick as many as you like.')
        const value = await ask('uses')
        reply(value)
        await request({ action: 'answer', runId: latest.current.runId, revision: latest.current.revision, value })
        await say('Got it.')
        await sleep(600)
      },
      providers: async () => {
        await clear()
        await say('First, connect the AI you already use.')
        await say('Bring a plan like ChatGPT or Claude, or an API key. If you don’t have one, skip this.', false, 60)
        const value = await ask('providers')
        reply(value ? `Connected ${value}` : 'Skip for now')
        await say(value ? 'Great. That’s ready to use.' : 'No problem. You can connect one anytime in Settings → Providers.')
        await sleep(600)
      },
      memories: async () => {
        await clear()
        await say('Now, what do your other assistants know about you?')
        await say('Bring it over and I won’t have to start from zero.')
        for (let again = false; ; again = true) {
          const text = await ask('memories', again)
          try {
            setBusy(true); setError(null)
            await saveMemories(text)
            setItems((list) => list.filter((item) => item.control !== 'memories'))
            reply(text ? 'Here’s what they know about me' : 'Not now')
            await say(text ? 'Thanks. I’ll remember that.' : 'No problem. You can add memories anytime in Settings.')
            break
          } catch (failure) {
            if (failure === STOP) throw failure
            setError(failure instanceof Error ? failure.message : 'That wasn’t saved. Try again.')
          } finally { setBusy(false) }
        }
        await sleep(600)
      },
      context: async () => {
        if (!await desktopCan('localSetup')) return
        await clear()
        await say('I can also bring over the AI tools on this computer.')
        await say('Pick the instructions, skills, agents and MCP servers you want me to have.', false, 60)
        const count = Number(await ask('context'))
        reply(count ? `Imported ${count} ${count === 1 ? 'item' : 'items'}` : 'Skip for now')
        await say(count ? 'Got them. We can pick up where you left off.' : 'No problem. You can do this anytime in Settings → Import.')
        await sleep(600)
      },
      computer: async () => {
        if (!await desktopCan('localComputer', 'agentHost')) return
        await clear()
        await say('Do you want me to work on this computer too?')
        await say('I only use what you allow. You can change it later in Settings.')
        const connected = await ask('computer') === 'connected'
        reply(connected ? 'This computer is connected' : 'Not now')
        await say(connected ? 'Perfect. I’ll ask before I do anything important here.' : 'No problem. You can connect it anytime in Settings → Desktop.')
        await sleep(600)
      },
      apps: async () => {
        await clear()
        await say('Last thing before I show you around.')
        await say('Connect your apps, and I’ll know what you’re working on.')
        await ask('apps')
        const connected = apps.current
        const tools = STORY_APPS.filter((slug) => connected instanceof Set && connected.has(slug))
        reply(tools.length ? `Connected ${tools.map((slug) => ONBOARDING_TOOL_LABELS[slug]).join(', ')}` : 'Skip for now')
        await request({ action: 'advance', runId: latest.current.runId, revision: latest.current.revision, connectedTools: tools })
        await say(tools.length ? 'Thanks, that helps a lot.' : 'No problem. You can connect them anytime in Extensions.')
        await sleep(600)
      },
      show: async () => {
        await clear()
        await say('Amazing! Let me take you through a tour of the app and tell you what I can do.', false, 70)
        await ask('show')
        reply('Show me')
        await sleep(500); setRail(true); await sleep(900)
      },
      tour: async () => {
        await clear()
        await say('I’m your Chief of Staff.')
        await say(<>I can orchestrate many AI employees to tackle your most ambitious tasks.<div className={styles.crew}>{CREW.map(([shape, color], index) => <span key={shape} className={styles.pop} style={{ animationDelay: `${300 + index * 110}ms` }}><Creature shape={shape} color={color} size={30} label="" animated={false} /></span>)}</div></>, false, 70)
        await sleep(900)
        for (const entry of RAIL) { await say(entry.line, false, 50); await fly(entry.key); await sleep(300) }
        await sleep(500)
        await request({ action: 'advance', runId: latest.current.runId, revision: latest.current.revision })
      },
      task: async () => {
        await clear()
        setCurrent('work')
        await say('Let’s get to work!')
        await say('Let’s create your first task and assign it to me.')
        for (;;) {
          const draft = await ask('task')
          try {
            setBusy(true)
            await prepareTask(draft)
            break
          } catch (failure) {
            if (failure === STOP) throw failure
            setError(failure instanceof Error ? failure.message : 'Your task wasn’t saved. Try again.')
            setItems((list) => list.filter((item) => item.control !== 'task'))
          } finally { setBusy(false) }
        }
        await flyAway()
        setItems((list) => list.filter((item) => item.control !== 'task'))
        setBadge(true); setLanding(null); await sleep(30); setLanding('work')
        const canRun = billing.current.executionAccess?.canExecute
        await say(canRun ? 'Saved on Work, and assigned to me.' : 'Saved on Work. I’ll pick it up as soon as you’re set up.')
        await sleep(700)
        if (canRun) return 'start'
      },
      plan: async () => {
        await clear()
        setCurrent('work')
        const returning = new URLSearchParams(window.location.search).has('onboarding_billing')
        const summary = billing.current, access = summary.executionAccess
        if (access?.canExecute) return 'start'
        // A paid plan that's on its way, a workspace that needs attention or someone who can't pay: the payment controls handle it.
        if (returning || !summary.canManage || access?.state === 'payment_pending' || access?.state === 'budget_exhausted' || access?.state === 'billing_suspended') {
          await say(returning ? 'Welcome back! Let me check on your plan.' : summary.canManage ? 'Before I start, your workspace needs attention.' : `${workspaceName} isn’t subscribed yet.`)
          const outcome = await ask('payment')
          return outcome === 'draft' ? 'draft' : 'start'
        }
        await say('Do you work in a team, or by yourself?')
        const choice = await ask('plan') as Plan
        reply(choice === 'teams' ? 'Teams, with my team' : choice === 'free' ? 'Free, just me' : 'Personal, just me')
        if (choice === 'free') return 'draft'
        await say(choice === 'teams' ? 'Great. I’ll send the invites once your plan is ready.' : 'Perfect. Let’s set up your plan.')
        await sleep(400)
        // Checkout leaves the page; the story picks up here when it returns.
        await request(async () => {
          if (!billing.current.initialized) await overlayAppClient.workspaces.initializeBilling(latest.current.workspaceId)
          const { url } = await overlayAppClient.workspaces.createBillingCheckout(latest.current.workspaceId, {
            planTier: choice, planAmountCents: PLAN_TIER_MIN_AMOUNT_CENTS[choice], topUpAmountCents: 800, autoTopUpEnabled: false, returnTo: 'onboarding', ...currentLegalAcceptancePayload(),
          })
          if (!url) throw new Error('Checkout could not be opened. Your task is saved.')
          trackOnboarding('onboarding_checkout_opened', { planTier: choice })
          navigateToOnboardingCheckout(url)
          return { completed: false, session: latest.current } as OnboardingSessionResponse
        }, false)
        // The page usually leaves for checkout. Where checkout opens elsewhere (the Chrome side panel, Overlay Desktop), wait for it here.
        await say(isDesktopShell() ? 'Finish checkout in your browser. I’ll be right here.' : 'Finish checkout in the new tab. I’ll be right here.')
        return (await ask('payment')) === 'draft' ? 'draft' : 'start'
      },
    }
    let ending: Ending = from === 'draft' ? 'draft' : 'start'
    if (from !== 'start' && from !== 'draft') {
      for (const chapter of CHAPTERS.slice(CHAPTERS.indexOf(from))) {
        const jump = await chapters[chapter]()
        if (jump) { ending = jump; break }
      }
    }
    if (ending === 'start') {
      const finished = await request(startTask, false)
      await finale(finished)
    } else {
      const prepared = latest.current
      const finished = await request(() => requestOnboarding(prepared.workspaceId, { action: 'finish', runId: prepared.runId, revision: prepared.revision, taskId: prepared.taskId!, start: false }), false)
      await finale(finished)
    }
  }, [ask, clear, desktopCan, finale, fly, flyAway, prepareTask, reply, request, saveMemories, say, sleep, startTask, workspaceName])

  // The script runs from wherever the saved session left off. Answers move the server along; the story keeps going.
  const playRef = useRef(play)
  useEffect(() => { playRef.current = play })
  useEffect(() => {
    reduce.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    void playRef.current(initial).catch((failure) => { if (failure !== STOP) setError(failure instanceof Error ? failure.message : 'Something went wrong.') })
    return () => { run.current += 1; waiting.current?.reject(STOP); waiting.current = null }
  }, [initial])
  useEffect(() => { if (landing) { const timer = window.setTimeout(() => setLanding(null), 520); return () => window.clearTimeout(timer) } }, [landing])

  const control = (kind: Control): ReactNode => {
    switch (kind) {
      case 'name': return <>
        <form className={styles.answer} onSubmit={(event) => { event.preventDefault(); if (name.trim()) answerWith('name', name.trim()) }}>
          <Input value={name} onChange={(event) => setName(event.target.value.slice(0, 80))} aria-label="Your name" autoComplete="given-name" autoFocus placeholder="Your name" className="h-auto border-0 bg-transparent p-0 focus-visible:ring-0" />
          <Button type="submit" variant="primary" size="icon-sm" className="rounded-full" aria-label="Send" disabled={!name.trim()}><ArrowUp /></Button>
        </form>
        {firstName && name === firstName ? <p className={styles.caption}>From your account</p> : null}
      </>
      case 'role': return <div className={styles.chips}>
        {ONBOARDING_ROLES.map((label, index) => <Button key={label} variant="outline" size="sm" className="rounded-full" style={{ animationDelay: `${index * 50}ms` }} onClick={() => { setRole(label); answerWith('role', label) }} aria-pressed={role === label}>{label}</Button>)}
      </div>
      case 'uses': {
        const choices = onboardingChoices({ ...session, step: 'daily' }).map((choice) => choice.label)
        return <div className={styles.chips}>
          {/* overlay:button-style: Toggle with a selected state, like the onboarding choice chips. */}
          {choices.map((label, index) => <Button key={label} variant="outline" size="sm" className="rounded-full aria-pressed:border-(--muted-light) aria-pressed:bg-(--surface-subtle)" style={{ animationDelay: `${index * 50}ms` }} aria-pressed={uses.has(label)}
            onClick={() => setUses((set) => { const next = new Set(set); if (!next.delete(label)) next.add(label); return next })}>{label}{uses.has(label) ? <Check className="size-3.5" aria-hidden /> : null}</Button>)}
          <Button variant="primary" size="sm" style={{ animationDelay: `${choices.length * 50}ms` }} disabled={uses.size === 0} onClick={() => answerWith('uses', [...uses].join(', '))}>Continue</Button>
        </div>
      }
      case 'providers': return <StoryProviders workspaceId={session.workspaceId} workspaceName={workspaceName} onAnswer={(names) => answerWith('providers', names.join(', '))} />
      case 'memories': return <OnboardingContext disabled={busy} onSave={(text) => answerWith('memories', text)} onSkip={() => answerWith('memories', '')} />
      case 'context': return <StoryAgentContext workspaceId={session.workspaceId} onAnswer={(count) => answerWith('context', String(count))} />
      case 'computer': return <StoryComputer workspaceId={session.workspaceId} onAnswer={(connected) => answerWith('computer', connected ? 'connected' : 'skipped')} />
      case 'apps': return <StoryApps connections={connections} onAnswer={(value) => answerWith('apps', value)} />
      case 'show': return <Button variant="primary" size="sm" onClick={() => answerWith('show', 'show')}>Show me<ArrowRight className="size-3.5" /></Button>
      case 'retry': return <Button variant="outline" size="sm" disabled={busy} onClick={() => answerWith('retry', 'retry')}>Try again</Button>
      case 'task': return <div className="flex flex-col gap-2.5">
        <div ref={taskCard} className={styles.task}>
          <Input value={task} onChange={(event) => setTask(event.target.value.slice(0, 3000))} placeholder="What should I work on?" aria-label="Task" autoComplete="off" autoFocus
            onKeyDown={(event) => { if (event.key === 'Enter' && task.trim() && !busy) answerWith('task', task.trim()) }}
            className="h-auto border-0 bg-transparent p-0 text-[15px] font-medium focus-visible:ring-0" />
          <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
            <span>Assigned to</span><span className={styles.assignee}><OverlayMark size={16} label="" />Overlay</span>
            <span className="flex-1" />
            <Button variant="primary" size="sm" disabled={!task.trim() || busy} onClick={() => answerWith('task', task.trim())}>{busy ? <Loader2 className="size-3.5 animate-spin" /> : null}Create task</Button>
          </div>
        </div>
        <div className={styles.chips}>
          {session.suggestions.map((suggestion, index) => <Button key={suggestion} variant="outline" size="sm" className="h-auto min-h-8 rounded-full py-1.5 text-left whitespace-normal" style={{ animationDelay: `${200 + index * 60}ms` }} disabled={busy} onClick={() => setTask(suggestion)}>{suggestion}</Button>)}
        </div>
      </div>
      case 'plan': return <StoryPlans plan={plan} onPlan={setPlan} invites={invites} onInvites={setInvites} accepted={accepted} onAccepted={setAccepted} busy={busy}
        onContinue={(emails) => { writeInvites(session.workspaceId, plan === 'teams' ? emails : []); answerWith('plan', plan) }} />
      case 'payment': return <OnboardingPaymentState
        workspaceId={session.workspaceId}
        workspaceName={workspaceName}
        personal={personal}
        billingContactName={session.workspaceContext?.billingContactName}
        showReply={false}
        summary={billingSummary}
        title={session.taskDraft ?? task}
        disabled={busy}
        onPrepare={async () => session}
        onStart={async () => answerWith('payment', 'start')}
        onFinishSetup={async () => answerWith('payment', 'draft')}
        onEdit={() => answerWith('payment', 'draft')}
      />
    }
  }

  return (
    <div ref={stage} className={styles.stage} data-rail={rail} data-gone={gone}>
      <nav className={styles.rail} aria-hidden>
        <span className={styles.railMark}><OverlayMark size={22} label="" /></span>
        {RAIL.map(({ key, Icon }) => <span key={key} ref={(node) => { if (node) slots.current.set(key, node); else slots.current.delete(key) }}
          className={styles.slot} data-on={lit.has(key)} data-land={landing === key} data-current={current === key && lit.has(key)}>
          <Icon size={16} aria-hidden />{key === 'work' && badge ? <b className={styles.badge}>1</b> : null}
        </span>)}
        <span className={styles.avatar} aria-hidden>{(session.profile.name || name || '?').slice(0, 1).toUpperCase()}</span>
      </nav>
      <div ref={main} className={styles.main}>
        <div className={styles.head}><Button variant="ghost" size="sm" disabled={busy || gone} onClick={onSkip}>Skip setup</Button></div>
        <div ref={scroller} className={styles.scroll}>
          <div className={`${styles.column} ${leaving ? styles.leaving : ''}`} aria-live="polite">
            <div className={styles.hero} data-size={hero}><OverlayMark size={112} motion="look" /></div>
            {items.map((item) => item.kind === 'typing'
              ? <div key={item.id} className={`${styles.bubble} ${styles.overlay} ${styles.typing}`} aria-label="Overlay is typing"><i /><i /><i /></div>
              : item.kind === 'control'
                ? <div key={item.id} className={`${styles.control} ${item.control === 'name' ? 'flex flex-col' : ''}`}>{control(item.control!)}</div>
                : <div key={item.id} className={`${styles.bubble} ${item.kind === 'user' ? styles.user : styles.overlay} ${item.wide ? styles.wide : ''}`}>{item.body}</div>)}
            {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          </div>
        </div>
      </div>
      <div ref={layer} className={styles.layer} aria-hidden />
    </div>
  )
}
