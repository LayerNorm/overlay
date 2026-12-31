'use client'

import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Button, Checkbox, Input } from '@overlay/ui/primitives'
import { LEGAL_DOCUMENTS } from '@/shared/legal/legal-documents'
import { EMAIL, PLANS, type Plan } from './story-content'
import { PILL, StoryActions } from './StoryList'
import styles from './story.module.css'

/** The onboarding story's plan answer. */

type PlansProps = {
  plan: Plan
  onPlan(plan: Plan): void
  busy: boolean
  /** What to know before choosing. */
  note?: string
  onContinue(emails: string[]): void
}

export function StoryPlans({ plan, onPlan, busy, note = 'You can change plans anytime in Settings.', onContinue }: PlansProps) {
  const [invites, onInvites] = useState('')
  const [accepted, onAccepted] = useState(false)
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
    <StoryActions>
      <Button variant="primary" size="sm" className={PILL} disabled={busy || (plan !== 'free' && !accepted) || Boolean(badEmail)} onClick={() => onContinue(emails)}>{label}<ArrowRight className="size-3.5" /></Button>
    </StoryActions>
    <p className="text-right text-xs text-muted-foreground">{note}</p>
  </div>
}
