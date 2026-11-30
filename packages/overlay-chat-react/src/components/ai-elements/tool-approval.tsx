'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, X } from 'lucide-react'
import { describeToolApproval, type ToolApprovalDescription } from '@overlay/chat-core'
import { Button } from '@overlay/ui/primitives'
import { Confirmation, ConfirmationAction, ConfirmationActions, ConfirmationBody, ConfirmationTitle } from './confirmation'

/** The usual ghost hover is the card's own fill, so it would not show. */
const ON_CARD = 'hover:bg-(--foreground)/8'

export type ToolApprovalRequest = { id: string; toolName: string; input: unknown }

/**
 * Asks the person before tools run. Every action is shown in full, and several waiting together share one card.
 * With `onDecide` each can be decided alone; without it (one decision covers the run) only together.
 */
export function ToolApproval({ requests, title, disabled = false, status, onDecideAll, onDecide, className }: {
  requests: readonly ToolApprovalRequest[]
  title?: string
  disabled?: boolean
  /** Replaces the buttons: already decided, or someone else decides. */
  status?: ReactNode
  onDecideAll(approved: boolean): void
  onDecide?(id: string, approved: boolean): void
  className?: string
}) {
  const several = requests.length > 1
  const described = requests.map((request) => ({ id: request.id, ...describeToolApproval(request.toolName, request.input) }))
  const heading = title ?? (several ? `Approve ${requests.length} actions?` : `${described[0]?.title ?? 'Continue'}?`)
  const showTitles = several || title !== undefined
  return (
    <Confirmation aria-label={heading} className={`w-full max-w-2xl p-3 ${className ?? ''}`}>
      <ConfirmationBody>
        <ConfirmationTitle className="px-1 text-[13px] leading-5">{heading}</ConfirmationTitle>
        <div className="mt-2 flex flex-col gap-3">
          {described.map((request) => (
            <div key={request.id} className="min-w-0">
              {showTitles ? (
                <div className="mb-1 flex min-h-6 items-center gap-1 pl-1">
                  <p className="min-w-0 flex-1 break-words text-xs text-(--muted)">{request.title}</p>
                  {several && onDecide && !status ? (
                    <>
                      <Button variant="ghost" size="icon-xs" className={ON_CARD} disabled={disabled} title="Approve"
                        aria-label={`Approve: ${request.title}`} onClick={() => onDecide(request.id, true)}><Check /></Button>
                      <Button variant="ghost" size="icon-xs" className={ON_CARD} disabled={disabled} title="Deny"
                        aria-label={`Deny: ${request.title}`} onClick={() => onDecide(request.id, false)}><X /></Button>
                    </>
                  ) : null}
                </div>
              ) : null}
              <ApprovalContent description={request} />
            </div>
          ))}
        </div>
        {status ? <p role="status" className="mt-2.5 px-1 text-xs text-(--muted)">{status}</p> : (
          <ConfirmationActions>
            <ConfirmationAction tone="primary" disabled={disabled} onClick={() => onDecideAll(true)}>
              {several ? 'Approve all' : 'Approve'}
            </ConfirmationAction>
            <ConfirmationAction disabled={disabled} onClick={() => onDecideAll(false)}>
              {several ? 'Deny all' : 'Deny'}
            </ConfirmationAction>
          </ConfirmationActions>
        )}
      </ConfirmationBody>
    </Confirmation>
  )
}

function ApprovalContent({ description: { code, details } }: { description: ToolApprovalDescription }) {
  const ref = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [clipped, setClipped] = useState(false)
  // The end of a long command matters most, so a cut-off one always says there is more.
  useEffect(() => {
    const node = ref.current
    if (!node || expanded) return
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [code, details.length, expanded])
  if (code === undefined && details.length === 0) return null
  return (
    <div className="overflow-hidden rounded-xl bg-(--surface-elevated)">
      <div ref={ref} dir="ltr" className={`flex flex-col gap-2 px-3 py-2.5 ${expanded ? '' : 'max-h-[170px] overflow-hidden'}`}>
        {code === undefined ? null : (
          <pre className="m-0 whitespace-pre-wrap bg-transparent p-0 font-mono text-xs leading-5 text-(--foreground) [overflow-wrap:anywhere]">{code}</pre>
        )}
        {details.length ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs leading-5">
            {details.map(({ label, value }, index) => (
              <div key={`${label}:${index}`} className="contents">
                <dt className="text-(--muted)">{label}</dt>
                <dd className="m-0 whitespace-pre-wrap text-(--foreground) [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      {clipped || expanded ? (
        <Button variant="ghost" size="xs" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
          className="mx-1.5 mb-1.5 font-normal">
          {expanded ? 'Show less' : 'Show all'}
        </Button>
      ) : null}
    </div>
  )
}
