'use client'

import { useState } from 'react'
import { Check, Copy, Loader2 } from 'lucide-react'
import { cn } from '@overlay/ui'
import { Button, Checkbox, Input, Textarea } from '@overlay/ui/primitives'
import { StageButton, stageField } from '@/components/stage/Stage'
import { LEGAL_DOCUMENTS } from '@/shared/legal/legal-documents'
import { ONBOARDING_TOOL_LABELS } from '@/shared/onboarding/session'
import { CONTEXT_IMPORT_PROMPT } from '../OnboardingContext'
import { BrandMark } from '../onboarding-logos'
import type { useOnboardingConnections } from '../OnboardingTools'
import { EMAIL, PLANS, STORY_APPS, type Plan } from './story-content'
import { StoryDone, StoryRow } from './StoryProviders'
import styles from './story.module.css'

/** Onboarding's larger answers: what other assistants know, connecting apps, and choosing a plan. */

export function StoryMemories({ busy, onAnswer }: { busy: boolean; onAnswer(text: string): void }) {
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  const copy = () => void navigator.clipboard.writeText(CONTEXT_IMPORT_PROMPT).then(() => setCopied(true), () => setCopied(false))
  const value = text.trim()
  return <>
    <StageButton onClick={copy}>{copied ? <Check /> : <Copy />}{copied ? 'Copied. Paste it into your assistant' : 'Copy the question to ask'}</StageButton>
    <Textarea aria-label="What your other assistants know about you" value={text} onChange={(event) => setText(event.target.value)} maxLength={20000} disabled={busy}
      placeholder="Paste its answer" className={cn(stageField, styles.paste)} />
    <StageButton variant={value ? 'primary' : 'outline'} disabled={busy} onClick={() => onAnswer(value)}>
      {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}{value ? 'Continue' : 'Skip for now'}
    </StageButton>
  </>
}

export function StoryApps({ connections, busy, onAnswer }: { connections: ReturnType<typeof useOnboardingConnections>; busy: boolean; onAnswer(): void }) {
  const isConnected = (slug: string) => connections.apps instanceof Set && connections.apps.has(slug)
  const any = STORY_APPS.some(isConnected)
  return <>
    <div className={styles.list}>
      {STORY_APPS.map((slug) => <StoryRow key={slug} icon={<BrandMark id={slug} size={17} />} title={ONBOARDING_TOOL_LABELS[slug]}
        end={isConnected(slug) ? <StoryDone>Connected</StoryDone>
          : <Button variant="secondary" size="sm" className="rounded-full" aria-label={`Connect ${ONBOARDING_TOOL_LABELS[slug]}`} disabled={connections.apps === null || Boolean(connections.connecting)} onClick={() => void connections.connect(slug)}>
            {connections.connecting === slug ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-label="Connecting" /> : 'Connect'}
          </Button>} />)}
    </div>
    {connections.error ? <p role="alert" className={styles.problem}>{connections.error}</p> : null}
    <StageButton variant={any ? 'primary' : 'outline'} disabled={busy || Boolean(connections.connecting)} onClick={onAnswer}>{any ? 'Continue' : 'Skip for now'}</StageButton>
  </>
}

export function StoryPlans({ plan, onPlan, busy, onContinue }: {
  plan: Plan
  onPlan(plan: Plan): void
  busy: boolean
  onContinue(emails: string[]): void
}) {
  const [invites, setInvites] = useState('')
  const [accepted, setAccepted] = useState(false)
  const emails = plan === 'teams' ? invites.split(/[\s,;]+/).filter(Boolean) : []
  const badEmail = emails.find((email) => !EMAIL.test(email))
  const paid = plan !== 'free'
  return <>
    <div className={styles.list} role="radiogroup" aria-label="Plan">
      {/* overlay:button-style: A full-width row in the list, with its own tick. */}
      {PLANS.map((option) => <Button key={option.id} variant="ghost" role="radio" aria-checked={plan === option.id} disabled={busy} className={styles.plan} onClick={() => onPlan(option.id)}>
        <span className={styles.tick} aria-hidden>{plan === option.id ? <Check size={11} strokeWidth={3} /> : null}</span>
        <span className="min-w-0 flex-1"><b>{option.name}</b><small>{option.detail}</small></span>
        <span className={styles.price}>{option.price}{option.per ? <small>{option.per}</small> : null}</span>
      </Button>)}
    </div>
    {plan === 'teams' ? <Input value={invites} onChange={(event) => setInvites(event.target.value)} placeholder="Teammates’ emails, separated by commas" aria-label="Invite teammates" autoComplete="off" aria-invalid={Boolean(badEmail)} className={cn(stageField, 'mb-2.5')} /> : null}
    {badEmail ? <p role="alert" className={styles.problem}>“{badEmail}” isn’t an email address.</p> : null}
    {paid ? <label className={styles.terms}>
      <Checkbox checked={accepted} onCheckedChange={(value) => setAccepted(value === true)} aria-label="Accept terms and privacy policy" />
      <span>I agree to the <a href={LEGAL_DOCUMENTS.terms.href} target="_blank" rel="noreferrer">Terms</a> and <a href={LEGAL_DOCUMENTS.privacy.href} target="_blank" rel="noreferrer">Privacy Policy</a>. What I pay becomes usage credit and renews monthly.</span>
    </label> : null}
    <StageButton variant="primary" disabled={busy || (paid && !accepted) || Boolean(badEmail)} onClick={() => onContinue(emails)}>
      {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : null}{paid ? 'Continue to payment' : 'Start for free'}
    </StageButton>
  </>
}
