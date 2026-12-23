'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@overlay/ui/primitives'
import { unstyledButton } from '@overlay/ui/control-reset'
import { MARKETING_SALES_URL } from '@/shared/marketing/marketing'
import { DESKTOP_DOWNLOAD_START_PATH } from '@/shared/web/latest-release'
import { FREE_PLAN_LIMIT_LABELS, PLAN_TIER_MIN_AMOUNT_CENTS, type PaidPlanTier } from '@/shared/billing/billing-pricing'
import { Item } from './PricingSections'
import s from './pricing.module.css'

const AMOUNTS: Record<PaidPlanTier, number[]> = { personal: [8, 20, 50], teams: [50, 100, 250] }

function AmountChips({ tier, value, onChange }: { tier: PaidPlanTier; value: number; onChange: (n: number) => void }) {
  return (
    <div className={`${s.chips} ${s.amounts}`} role="radiogroup" aria-label="Monthly amount">
      {AMOUNTS[tier].map((n) => (
        <Button
          variant="ghost"
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          className={unstyledButton(value === n ? `${s.chip} ${s.on}` : s.chip)}
          onClick={() => onChange(n)}
        >
          ${n}
        </Button>
      ))}
    </div>
  )
}

/** The four plans. Personal and Teams start at their minimum and take any higher amount at checkout. */
export function PricingPlans({ appHref }: { appHref: string }) {
  const [personal, setPersonal] = useState(PLAN_TIER_MIN_AMOUNT_CENTS.personal / 100)
  const [teams, setTeams] = useState(PLAN_TIER_MIN_AMOUNT_CENTS.teams / 100)
  return (
    <section id="plans" className={s.plansSection}>
      <div className={s.lab}>
        <h2>Plans</h2>
        <p>Personal is for one person. Teams adds a shared workspace for people and agents. Both are paid by usage, from the amount you choose.</p>
      </div>
      <div>
        <div className={s.tiers}>
          <div className={`${s.kind} ${s.tier}`}>
            <h3>Free</h3>
            <div className={s.price}><b>$0</b>forever</div>
            <p className={s.who}>Everything on your computer, with your own models.</p>
            <Link className={`btn ghost ${s.cta} ${s.ctaLow}`} href={DESKTOP_DOWNLOAD_START_PATH}>Download Overlay</Link>
            <ul>
              <Item>The full Overlay Desktop app</Item>
              <Item>Agents that work on your computer</Item>
              <Item>Your own ChatGPT, Claude or API key</Item>
              <Item>Personal scope</Item>
              <Item muted>{FREE_PLAN_LIMIT_LABELS.storage} of cloud storage</Item>
              <Item muted>{FREE_PLAN_LIMIT_LABELS.memories} memories</Item>
              <Item muted>{FREE_PLAN_LIMIT_LABELS.syncedThreads} threads synced to the cloud</Item>
              <Item muted>{FREE_PLAN_LIMIT_LABELS.webSearches} web searches a month</Item>
            </ul>
          </div>
          <div className={`${s.kind} ${s.tier}`}>
            <h3>Personal</h3>
            <div className={s.price}><b>${personal}</b>a month</div>
            <p className={s.who}>For one person, with Overlay’s cloud.</p>
            <AmountChips tier="personal" value={personal} onChange={setPersonal} />
            <Link className={`btn primary ${s.cta}`} href={appHref}>Start Personal</Link>
            <ul>
              <Item muted>Everything in Free</Item>
              <Item>${personal} of usage credit each month</Item>
              <Item>Hosted premium models</Item>
              <Item>Overlay Cloud computers</Item>
              <Item>Web search, browser tasks, images and video</Item>
              <Item>Unlimited synced threads and memories</Item>
              <Item>10 GB of storage for every $8</Item>
            </ul>
          </div>
          <div className={`${s.kind} ${s.tier}`}>
            <h3>Teams</h3>
            <div className={s.price}><b>${teams}</b>a month</div>
            <p className={s.who}>For people and agents working together.</p>
            <AmountChips tier="teams" value={teams} onChange={setTeams} />
            <Link className={`btn primary ${s.cta}`} href={appHref}>Start Teams</Link>
            <ul>
              <Item muted>Everything in Personal</Item>
              <Item>${teams} of shared credit each month</Item>
              <Item>Workspace scope: shared agents, channels, files and memories</Item>
              <Item>Personal scope for every member</Item>
              <Item>Invite your team, with no per-seat fee</Item>
              <Item>Owners set budgets and roles</Item>
              <Item>Overlay in Slack</Item>
            </ul>
          </div>
          <div className={`${s.kind} ${s.tier}`}>
            <h3>Enterprise</h3>
            <div className={s.price}><b>Custom</b></div>
            <p className={s.who}>Self-hosted, with an engineer from our team.</p>
            <a className={`btn ghost ${s.cta} ${s.ctaLow}`} href={MARKETING_SALES_URL} target="_blank" rel="noopener noreferrer">Talk to the founder</a>
            <ul>
              <Item muted>Everything in Teams</Item>
              <Item>Run Overlay in your own cloud</Item>
              <Item>A forward-deployed engineer</Item>
              <Item>Your own model providers and data residency</Item>
              <Item>Single sign-on</Item>
              <Item>Contract and invoicing</Item>
            </ul>
          </div>
        </div>
        <p className={s.note}>
          <b>Choose any monthly amount.</b> Personal starts at $8 and Teams at $50. Pick a higher amount, or change it any time in billing settings. Unused credit doesn’t roll over.
        </p>
      </div>
    </section>
  )
}
