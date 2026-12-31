/** The tasks an agent proposed in a thread, as the thread shows them. */
import type { WorkStatus } from '@overlay/app-core'

type Proposal = { status: WorkStatus; archived: boolean }
export type ProposalState = 'waiting' | 'approved' | 'dismissed'

export const PROPOSAL_LABELS: Record<ProposalState, string> = { waiting: 'Needs approval', approved: 'Approved', dismissed: 'Dismissed' }

export function proposalState(item: Proposal): ProposalState {
  if (item.archived) return 'dismissed'
  return item.status === 'proposed' ? 'waiting' : 'approved'
}

/** "Proposed 7 tasks · 5 need approval · 2 approved", counting only the states present. */
export function proposalSummary(items: readonly Proposal[]): string {
  const states = items.map(proposalState)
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
