'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import type { WorkStatus } from '@overlay/app-core'
import {
  Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle,
} from '@overlay/ui/ai'
import { StatusIcon } from './work-ui'

export type ThreadProposal = {
  id: string
  title: string
  status: WorkStatus
  archived: boolean
  href: string
}

type ProposalState = 'waiting' | 'approved' | 'dismissed'

const LABELS: Record<ProposalState, string> = { waiting: 'Needs approval', approved: 'Approved', dismissed: 'Dismissed' }

function stateOf(item: ThreadProposal): ProposalState {
  if (item.archived) return 'dismissed'
  return item.status === 'proposed' ? 'waiting' : 'approved'
}

/** "Proposed 7 tasks · 5 need approval · 2 approved", counting only the states present. */
export function proposalTraceSummary(items: readonly ThreadProposal[]) {
  const states = items.map(stateOf)
  const waiting = states.filter((state) => state === 'waiting').length
  const approved = states.filter((state) => state === 'approved').length
  const dismissed = states.filter((state) => state === 'dismissed').length
  return [
    `Proposed ${items.length} task${items.length === 1 ? '' : 's'}`,
    waiting ? `${waiting} need${waiting === 1 ? 's' : ''} approval` : '',
    approved ? `${approved} approved` : '',
    dismissed ? `${dismissed} dismissed` : '',
  ].filter(Boolean).join(' · ')
}

/**
 * The tasks one reply proposed, as a row like the tool-call and assignment rows. It is open while any still needs
 * approval, so the proposals show with the reply; each opens in Work, where it is approved or dismissed.
 */
export function ProposalTrace({ items }: { items: readonly ThreadProposal[] }) {
  const waiting = items.some((item) => stateOf(item) === 'waiting')
  const [open, setOpen] = useState<boolean | null>(null)
  if (items.length === 0) return null
  return (
    <Trace className="mb-2 px-1 py-0.5" data-response-proposals>
      <TraceCollapsible open={open ?? waiting} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger className="py-1 text-[13px] leading-5">
          <TraceLine>
            <StatusIcon status="proposed" size={14} />
            <TraceTitle>{proposalTraceSummary(items)}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="ml-0 pl-0">
          <Trace className="gap-0.5 pt-0.5">
            {items.map((item) => (
              <Link
                key={item.id}
                href={item.href}
                className="group/proposal block w-fit max-w-full rounded-lg py-0.5 outline-none focus-visible:ring-3 focus-visible:ring-(--foreground)/15"
              >
                <TraceLine>
                  <StatusIcon status={item.status} size={14} />
                  <TraceTitle title={item.title}>{item.title}</TraceTitle>
                  <span className="shrink-0 text-(--muted-light)">{LABELS[stateOf(item)]}</span>
                  <TraceIcon className="opacity-0 transition-opacity group-hover/proposal:opacity-100 group-focus-visible/proposal:opacity-100">
                    <ArrowUpRight />
                  </TraceIcon>
                </TraceLine>
              </Link>
            ))}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}
