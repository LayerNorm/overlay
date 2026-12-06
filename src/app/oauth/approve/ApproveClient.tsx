'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import type { McpApprovalResource } from '@overlay/api-client'
import { Button } from '@overlay/ui/primitives'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import { LandingAuthPageChrome } from '@/app/auth/_components/AuthPageChrome'
import { useSignInRedirect } from '../useSignInRedirect'

const ROLE: Record<McpApprovalResource['currentRole'], string> = { owner: 'an owner', admin: 'an admin', member: 'a member' }

/** The change in one sentence, as the person will read it before approving. */
/** The line under the headline: who exactly (their email), and what happens. */
export function approvalDetail(approval: McpApprovalResource): string {
  const who = approval.memberEmail && approval.memberEmail !== approval.memberName ? approval.memberEmail : 'They'
  return approval.action === 'remove'
    ? `${who} ${who === 'They' ? 'lose' : 'loses'} access to the workspace. You can invite them again later.`
    : `${who} ${who === 'They' ? 'are' : 'is'} ${ROLE[approval.currentRole]} now.`
}

export function approvalHeadline(approval: McpApprovalResource): string {
  if (approval.action === 'remove') return `${approval.clientName} wants to remove ${approval.memberName} from ${approval.workspaceName}`
  return `${approval.clientName} wants to make ${approval.memberName} ${ROLE[approval.newRole ?? 'member']} in ${approval.workspaceName}`
}

export function ApproveClient() {
  const params = useSearchParams()
  const request = params.get('request') ?? ''
  const { ready } = useSignInRedirect()
  const [approval, setApproval] = useState<McpApprovalResource | null>(null)
  const [error, setError] = useState<string | null>(request ? null : 'This link is incomplete.')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<'approve' | 'decline' | null>(null)

  useEffect(() => {
    if (!ready || !request) return
    let cancelled = false
    void overlayAppClient.mcpAccess.describeApproval(request).then(
      (described) => { if (!cancelled) setApproval(described) },
      (loadError: unknown) => { if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load this request.') },
    )
    return () => { cancelled = true }
  }, [ready, request])

  const decide = async (decision: 'approve' | 'decline') => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await overlayAppClient.mcpAccess.decideApproval({ request, decision })
      setDone(decision)
    } catch (decideError) {
      setError(decideError instanceof Error ? decideError.message : 'Could not complete the request.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <LandingAuthPageChrome>
      {done ? (
        <div>
          <h1 className="font-serif text-2xl leading-snug text-(--foreground)">{done === 'approve' ? 'Done' : 'Declined'}</h1>
          <p className="mt-3 text-sm leading-6 text-(--muted)">
            {done === 'approve' ? 'The change is made. ' : 'Nothing changed. '}
            You can go back to {approval?.clientName ?? 'the app'}.
          </p>
        </div>
      ) : error && !approval ? (
        <div>
          <h1 className="font-serif text-2xl text-(--foreground)">Can&rsquo;t open this request</h1>
          <p role="alert" className="mt-3 text-sm leading-6 text-(--muted)">{error}</p>
        </div>
      ) : !approval ? (
        <p className="text-sm text-(--muted)">Loading…</p>
      ) : (
        <div className="space-y-6">
          <div>
            <h1 className="font-serif text-2xl leading-snug text-(--foreground)">{approvalHeadline(approval)}</h1>
            <p className="mt-2 text-sm leading-6 text-(--muted)">
              {approvalDetail(approval)}
              {' '}Nothing changes unless you approve.
            </p>
          </div>
          {error ? <p role="alert" className="text-xs text-red-500">{error}</p> : null}
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => void decide('decline')}>Decline</Button>
            <Button variant="primary" className="flex-1" disabled={busy} onClick={() => void decide('approve')}>{busy ? 'Working…' : 'Approve'}</Button>
          </div>
        </div>
      )}
    </LandingAuthPageChrome>
  )
}
