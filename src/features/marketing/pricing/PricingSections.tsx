import type { CSSProperties, ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, Check, Minus } from 'lucide-react'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@overlay/ui/primitives'
import { MarketingPageHead } from '@/features/marketing/components/StaticMarketingShell'
import { MARKETING_SALES_URL } from '@/shared/marketing/marketing'
import { DESKTOP_DOWNLOAD_START_PATH } from '@/shared/web/latest-release'
import { FREE_PLAN_LIMIT_LABELS } from '@/shared/billing/billing-pricing'
import s from './pricing.module.css'

const TRUST = [
  ['Credit is spent first', 'Nothing is charged to your card for usage while credit remains.'],
  ['On-demand is off until you turn it on', 'Out of the box, paid resources stop when credit runs out.'],
  ['Every line is itemized', 'Each resource is totaled separately, to the cent, with its quantity.'],
  ['Your limit is the limit', 'Automatic top-ups never go past the monthly limit you set.'],
] as const

const FAQ = [
  ['What can I do on the Free plan?', `Everything in Overlay Desktop. Agents work on your computer with your own ChatGPT or Claude subscription or an API key. Free includes ${FREE_PLAN_LIMIT_LABELS.storage} of cloud storage, ${FREE_PLAN_LIMIT_LABELS.memories} memories, ${FREE_PLAN_LIMIT_LABELS.syncedThreads} threads synced to the cloud and ${FREE_PLAN_LIMIT_LABELS.webSearches} web searches a month. Hosted models and Overlay Cloud computers need a paid plan.`],
  ['What happens when I reach a Free limit?', 'Nothing is deleted. Overlay keeps working on your computer, and new files, memories or synced threads wait until you free up space or move to Personal.'],
  ['How do Personal and Teams differ?', 'Personal is for one person and has only the personal scope. Teams adds a workspace scope, where everyone you invite shares agents, channels, files and memories. Each member of a team still has their own personal scope.'],
  ['Is Teams priced per seat?', 'No. A team pays one monthly amount, from $50, that becomes shared usage credit. Invite as many people as you like.'],
  ['Can I pay more than $8 or $50?', 'Yes. Choose any monthly amount at or above your plan’s starting price, up to $500. It all becomes usage credit, and you can change it any time.'],
  ['What uses my credit?', 'Hosted model inference, Overlay Cloud computers, web search, browser tasks, and image and video generation. Storage isn’t charged: paid plans include 10 GB for every $8 a month.'],
  ['Does unused credit roll over?', 'No. Each month starts with the credit your plan buys. Anything left at renewal, including credit you added, does not carry over.'],
  ['How does Enterprise work?', 'You run Overlay in your own cloud, and an engineer from our team helps you set it up and build your first agents. Book a call with the founder to start.'],
] as const

type Cell = string | boolean
const COMPARE: Array<[group: string, rows: Array<[label: string, free: Cell, personal: Cell, teams: Cell, enterprise: Cell]>]> = [
  ['Price', [
    ['Monthly amount', '$0', 'From $8', 'From $50', 'Custom'],
    ['People', '1', '1', 'Unlimited', 'Unlimited'],
  ]],
  ['Scopes', [
    ['Personal scope', true, true, true, true],
    ['Workspace scope', false, false, true, true],
  ]],
  ['On your computer', [
    ['Overlay Desktop', true, true, true, true],
    ['Agents on your computer', true, true, true, true],
    ['Your own subscriptions and API keys', true, true, true, true],
  ]],
  ['In the cloud', [
    ['Hosted premium models', false, 'From credit', 'From credit', true],
    ['Overlay Cloud computers', false, 'From credit', 'From credit', 'Your cloud'],
    ['Web search', `${FREE_PLAN_LIMIT_LABELS.webSearches} a month`, 'From credit', 'From credit', true],
    ['Cloud browser tasks', false, 'From credit', 'From credit', true],
    ['Cloud storage', FREE_PLAN_LIMIT_LABELS.storage, '10 GB per $8', '10 GB per $8', 'Your cloud'],
    ['Memories', FREE_PLAN_LIMIT_LABELS.memories, 'Unlimited', 'Unlimited', 'Unlimited'],
    ['Synced threads', FREE_PLAN_LIMIT_LABELS.syncedThreads, 'Unlimited', 'Unlimited', 'Unlimited'],
  ]],
  ['Working together', [
    ['Shared channels with people and agents', false, false, true, true],
    ['Overlay in Slack', false, false, true, true],
    ['Budgets and roles', false, false, true, true],
  ]],
  ['Enterprise', [
    ['Self-hosting', false, false, false, true],
    ['Forward-deployed engineer', false, false, false, true],
    ['Single sign-on', false, false, false, true],
  ]],
]

export function PricingHero() {
  return (
    <MarketingPageHead
      label="Pricing"
      title={<>Free on your computer. <span className="k" style={{ '--k': '#ea580c' } as CSSProperties}>Pay for the cloud</span> when you need it.</>}
      lead="Overlay Desktop is free with your own model subscriptions. Personal and Teams plans turn a monthly amount into usage credit for hosted models and cloud computers, with 10 GB of storage for every $8."
    >
      <div className="actions">
        <Link className="btn primary" href={DESKTOP_DOWNLOAD_START_PATH}>Download Overlay <ArrowRight className="i go" /></Link>
        <a className="btn ghost" href="#compare">Compare plans</a>
      </div>
    </MarketingPageHead>
  )
}

export function Item({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  return (
    <li className={muted ? s.plus : undefined}>
      <Check className={s.i} aria-hidden="true" />
      {children}
    </li>
  )
}

export function PricingScopes() {
  return (
    <section id="scopes">
      <div className={s.lab}>
        <h2>Personal and workspace</h2>
        <p>Every thread, agent, file and memory belongs to a scope. The scope decides who can see it.</p>
      </div>
      <div>
        <div className={s.kinds}>
          <div className={s.kind}>
            <h3>Personal scope</h3>
            <p className={s.scopeText}>Only you can see it. Your agents keep your private memories, files and connections.</p>
            <div className={s.scopeIn}><span>Free</span><span>Personal</span><span>Teams</span><span>Enterprise</span></div>
          </div>
          <div className={s.kind}>
            <h3>Workspace scope</h3>
            <p className={s.scopeText}>Everyone in the workspace shares it. People and agents work in the same channels, with shared files and memories.</p>
            <div className={s.scopeIn}><span>Teams</span><span>Enterprise</span></div>
          </div>
        </div>
      </div>
    </section>
  )
}

function CompareCell({ value }: { value: Cell }) {
  if (value === true) return <Check className={`${s.i} ${s.yes}`} aria-label="Included" />
  if (value === false) return <Minus className={`${s.i} ${s.no}`} aria-label="Not included" />
  return <>{value}</>
}

export function PricingCompare() {
  return (
    <section id="compare">
      <div className={s.lab}><h2>Compare plans</h2></div>
      <div className={s.cmpWrap}>
        <table className={s.cmp}>
          <thead><tr><th><span className="sr-only">Feature</span></th><th>Free</th><th>Personal</th><th>Teams</th><th>Enterprise</th></tr></thead>
          <tbody>
            {COMPARE.map(([group, rows]) => [
              <tr key={group} className={s.grp}><td colSpan={5}>{group}</td></tr>,
              ...rows.map(([label, ...cells]) => (
                <tr key={label}><td>{label}</td>{cells.map((cell, i) => <td key={i}><CompareCell value={cell} /></td>)}</tr>
              )),
            ])}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export function PricingTrust() {
  return (
    <section>
      <div className={s.lab}><h2>No surprises</h2></div>
      <div className={s.trust}>
        {TRUST.map(([title, text]) => (
          <div key={title}>
            <h3><Check className={s.i} aria-hidden="true" />{title}</h3>
            <p>{text}</p>
          </div>
        ))}
      </div>
    </section>
  )
}

export function PricingFaq() {
  return (
    <section>
      <div className={s.lab}><h2>Questions</h2></div>
      <Accordion type="single" collapsible className="faq flush">
        {FAQ.map(([question, answer]) => (
          <AccordionItem key={question} value={question} className="last:border-b">
            <AccordionTrigger className="faq-q">{question}</AccordionTrigger>
            <AccordionContent className="body faq-a">{answer}</AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  )
}

export function PricingEnd() {
  return (
    <section className="sec">
      <div className="head center">
        <h2 className="h2">Start with your first real task.</h2>
        <div className="actions">
          <Link className="btn primary" href={DESKTOP_DOWNLOAD_START_PATH}>Download Overlay <ArrowRight className="i go" /></Link>
          <a className="btn ghost" href={MARKETING_SALES_URL} target="_blank" rel="noopener noreferrer">Talk to the founder</a>
        </div>
      </div>
    </section>
  )
}
