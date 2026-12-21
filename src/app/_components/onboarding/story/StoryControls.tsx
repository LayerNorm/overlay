'use client'

import { ArrowRight, Check, Loader2 } from 'lucide-react'
import { Button, Checkbox, Input } from '@overlay/ui/primitives'
import { LEGAL_DOCUMENTS } from '@/shared/legal/legal-documents'
import { ONBOARDING_TOOL_LABELS } from '@/shared/onboarding/session'
import { BrandMark } from '../onboarding-logos'
import type { useOnboardingConnections } from '../OnboardingTools'
import { EMAIL, PLANS, STORY_APPS, type Plan } from './story-content'
import styles from './story.module.css'

/** The onboarding story's two larger answers: connecting apps, and choosing a plan. */

export function StoryApps({ connections, onAnswer }: { connections: ReturnType<typeof useOnboardingConnections>; onAnswer(value: 'done' | 'skip'): void }) {
  return <div className="flex flex-col gap-3">
    <div className={styles.apps}>
      {STORY_APPS.map((slug, index) => {
        const connected = connections.apps instanceof Set && connections.apps.has(slug)
        return <div key={slug} className={styles.app} style={{ animationDelay: `${index * 60}ms` }}>
          <span className={styles.logo}><BrandMark id={slug} size={16} /></span>
          <b className="text-[13px] font-medium">{ONBOARDING_TOOL_LABELS[slug]}</b>
          {connected ? <span className="flex h-6 items-center gap-1 text-xs text-muted-foreground"><Check size={13} />Connected</span>
            : <Button variant="outline" size="xs" disabled={connections.apps === null || Boolean(connections.connecting)} onClick={() => void connections.connect(slug)}>
              {connections.connecting === slug ? <><Loader2 className="size-3 animate-spin" />Connecting</> : 'Connect'}
            </Button>}
        </div>
      })}
    </div>
    {connections.error ? <p role="alert" className="text-xs text-destructive">{connections.error}</p> : null}
    <div className="flex items-center gap-2">
      <Button variant="primary" size="sm" disabled={Boolean(connections.connecting)} onClick={() => onAnswer('done')}>Continue</Button>
      <Button variant="ghost" size="sm" disabled={Boolean(connections.connecting)} onClick={() => onAnswer('skip')}>Skip for now</Button>
    </div>
  </div>
}

type PlansProps = {
  plan: Plan
  onPlan(plan: Plan): void
  invites: string
  onInvites(value: string): void
  accepted: boolean
  onAccepted(value: boolean): void
  busy: boolean
  onContinue(emails: string[]): void
}

export function StoryPlans({ plan, onPlan, invites, onInvites, accepted, onAccepted, busy, onContinue }: PlansProps) {
  const emails = invites.split(/[\s,;]+/).filter(Boolean)
  const badEmail = emails.find((email) => !EMAIL.test(email))
  const label = plan === 'free' ? 'Continue free' : `Continue with ${plan === 'teams' ? 'Teams' : 'Personal'}`
  return <div className="flex flex-col gap-3">
    <div className={styles.plans}>
      {PLANS.map((option, index) => <Button key={option.id} variant="outline" aria-pressed={plan === option.id} className={`${styles.plan} h-auto items-start justify-start whitespace-normal`} style={{ animationDelay: `${index * 80}ms` }} onClick={() => onPlan(option.id)}>
        <b className="text-sm font-semibold">{option.name}</b>
        <span className="text-[13px]">{option.price}</span>
        <small className="text-xs font-normal text-muted-foreground">{option.detail}</small>
      </Button>)}
    </div>
    {plan === 'teams' ? <Input value={invites} onChange={(event) => onInvites(event.target.value)} placeholder="Invite by email: alex@company.com, sam@company.com" aria-label="Invite by email" autoComplete="off" aria-invalid={Boolean(badEmail)} /> : null}
    {badEmail ? <p role="alert" className="text-xs text-destructive">“{badEmail}” isn’t an email address.</p> : null}
    {plan !== 'free' ? <label className="flex items-start gap-2 text-xs text-muted-foreground">
      <Checkbox checked={accepted} onCheckedChange={(value) => onAccepted(value === true)} aria-label="Accept terms and privacy policy" />
      <span>I agree to the <a className="underline" href={LEGAL_DOCUMENTS.terms.href} target="_blank" rel="noreferrer">Terms of Service</a> and <a className="underline" href={LEGAL_DOCUMENTS.privacy.href} target="_blank" rel="noreferrer">Privacy Policy</a>. Your monthly amount becomes usage credit and renews monthly.</span>
    </label> : null}
    <div className="flex items-center gap-2">
      <Button variant="primary" size="sm" disabled={busy || (plan !== 'free' && !accepted) || Boolean(badEmail)} onClick={() => onContinue(emails)}>{label}<ArrowRight className="size-3.5" /></Button>
    </div>
    <p className="text-xs text-muted-foreground">Choose <b>Teams</b> to invite people to work with you and your AI employees. Change plans anytime in Settings.</p>
  </div>
}
