'use client'

import { useId, useState, type ReactNode } from 'react'
import { Check, Minimize2, Maximize2, X } from 'lucide-react'
import { describeToolApproval, type ToolApprovalDescription } from '@overlay/chat-core'
import {
  Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceLine, TraceTitle,
} from '@overlay/ui/ai'
import { Button } from '@overlay/ui/primitives'
import { ConfirmationAction } from './confirmation'

export type ToolApprovalRequest = { id: string; toolName: string; input: unknown }

type DescribedRequest = ToolApprovalDescription & { id: string }

/**
 * Asks the person before tools run, as a tool row with its decision beside it. Like other tool rows it is closed until
 * opened, and then shows everything the tool will receive. Several actions waiting together are one row that opens to
 * a list. With `onDecide` each can be decided alone; without it (one decision covers the run) only together.
 */
export function ToolApproval({ requests, disabled = false, status, onDecideAll, onDecide, className, footer }: {
  requests: readonly ToolApprovalRequest[]
  disabled?: boolean
  /** Replaces the buttons: already decided, or someone else decides. */
  status?: ReactNode
  onDecideAll(approved: boolean): void
  onDecide?(id: string, approved: boolean): void
  className?: string
  /** Puts the decision under the request instead of beside it, with this at the end of its row (null for nothing). */
  footer?: ReactNode
}) {
  const stacked = footer !== undefined
  const reviewCode = requests.some(request => request.toolName === 'run_public_code')
  const several = requests.length > 1
  const described = requests.map((request) => ({ id: request.id, ...describeToolApproval(request.toolName, request.input) }))
  const label = several ? `Approve ${requests.length} actions?` : `${described[0]?.title ?? 'Continue'}?`
  const decision = status
    ? <span role="status" className="text-xs text-(--muted-light)">{status}</span>
    : (
      <span className="flex shrink-0 items-center gap-1">
        <ConfirmationAction tone="primary" disabled={disabled} onClick={() => onDecideAll(true)} className="px-3">
          {several ? 'Approve all' : 'Approve'}
        </ConfirmationAction>
        <ConfirmationAction disabled={disabled} onClick={() => onDecideAll(false)} className="px-3">
          {several ? 'Deny all' : 'Deny'}
        </ConfirmationAction>
      </span>
    )
  return (
    <div data-slot="tool-approval" role="group" aria-label={label} className={`min-w-0 w-full pr-1 ${className ?? ''}`}>
      <ApprovalRow
        key={several ? (reviewCode ? 'programs' : 'several') : described[0]?.id}
        label={label}
        emphasized
        defaultOpen={reviewCode}
        actions={stacked ? null : decision}
        content={several ? (
          <Trace className="gap-1">
            {described.map((request) => (
              <ApprovalRow
                key={request.id}
                defaultOpen={request.program !== undefined}
                label={request.title}
                content={approvalContent(request)}
                actions={onDecide && !status
                  ? <DecideOne request={request} disabled={disabled} onDecide={onDecide} />
                  : null}
              />
            ))}
          </Trace>
        ) : described[0] ? approvalContent(described[0]) : null}
      />
      {stacked ? <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{decision}{footer}</div> : null}
    </div>
  )
}

function DecideOne({ request, disabled, onDecide }: {
  request: DescribedRequest
  disabled: boolean
  onDecide(id: string, approved: boolean): void
}) {
  return (
    <span className="flex shrink-0 items-center">
      <Button variant="ghost" size="icon-xs" disabled={disabled} title="Approve"
        aria-label={`Approve: ${request.title}`} onClick={() => onDecide(request.id, true)}><Check /></Button>
      <Button variant="ghost" size="icon-xs" disabled={disabled} title="Deny"
        aria-label={`Deny: ${request.title}`} onClick={() => onDecide(request.id, false)}><X /></Button>
    </span>
  )
}

/** A tool row with its decision beside it. The buttons stay outside the trigger, so they never open the row. */
function ApprovalRow({ label, defaultOpen = false, emphasized = false, actions, content }: {
  label: string
  defaultOpen?: boolean
  emphasized?: boolean
  actions: ReactNode
  content: ReactNode
}) {
  const title = (
    <TraceLine className={emphasized ? 'text-(--foreground)' : undefined}>
      <TraceTitle className="whitespace-normal">{label}</TraceTitle>
    </TraceLine>
  )
  return (
    <TraceCollapsible defaultOpen={defaultOpen}>
      <div className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1.5">
        {content ? <TraceCollapsibleTrigger>{title}</TraceCollapsibleTrigger> : title}
        {actions}
      </div>
      {content ? <TraceCollapsibleContent className="mt-1 ml-0 pl-0">{content}</TraceCollapsibleContent> : null}
    </TraceCollapsible>
  )
}

function ProgramPreview({ language, source }: NonNullable<ToolApprovalDescription['program']>) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const lines = source.split('\n').length - Number(source.endsWith('\n'))
  const name = language === 'javascript' ? 'JavaScript' : language === 'typescript' ? 'TypeScript' : language === 'python' ? 'Python' : language
  return (
    <div className="min-w-0 overflow-hidden rounded-[14px] bg-(--soft-group)">
      <div className="flex items-center gap-2 px-3 pt-1.5">
        <span className="min-w-0 font-medium text-(--foreground) [overflow-wrap:anywhere]">{name}</span>
        <span className="shrink-0">{lines} {lines === 1 ? 'line' : 'lines'}</span>
        <Button type="button" variant="ghost" className="ml-auto h-6 gap-1.5 px-1.5 text-xs"
          aria-controls={id} aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
          {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          {expanded ? 'Compact' : 'Expand'}
        </Button>
      </div>
      <pre id={id} tabIndex={0} aria-label="Program source" dir="ltr"
        className={`m-0 overflow-auto overscroll-contain bg-transparent px-3 py-2 font-mono text-xs leading-5 text-(--foreground) [tab-size:4] focus-visible:outline-offset-[-2px] ${expanded ? 'max-h-[60vh] whitespace-pre-wrap [overflow-wrap:anywhere]' : 'max-h-34 whitespace-pre [overflow-wrap:normal]'}`}><code>{source}</code></pre>
    </div>
  )
}

/** Everything the tool will receive, whole; null when it receives nothing. */
function approvalContent({ code, details, program }: ToolApprovalDescription): ReactNode {
  if (!program && code === undefined && details.length === 0) return null
  return (
    <div dir="ltr" className="flex max-w-2xl flex-col gap-1.5 text-xs leading-5 text-(--muted)">
      {program && <ProgramPreview {...program} />}
      {code === undefined ? null : (
        <pre className="m-0 whitespace-pre-wrap bg-transparent p-0 font-mono text-xs leading-5 [overflow-wrap:anywhere]">{code}</pre>
      )}
      {details.length ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
          {details.map(({ label, value }, index) => (
            <div key={`${label}:${index}`} className="contents">
              <dt className="text-(--muted-light)">{label}</dt>
              <dd className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  )
}
