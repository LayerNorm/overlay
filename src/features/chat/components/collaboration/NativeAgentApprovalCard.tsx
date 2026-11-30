'use client'

import { useRef, useState } from 'react'
import { ToolApproval } from '@overlay/chat-react'
import { toast } from '@overlay/ui/primitives'
import { useAuth } from '@/contexts/AuthContext'
import { overlayAppClient } from '@/shared/app/overlay-app-client'
import type { NativeAgentApproval } from '@/shared/agents/native-agent-approval'

export function NativeAgentApprovalCard({ approval }: { approval: NativeAgentApproval }) {
  const { user } = useAuth()
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const inFlight = useRef(false)
  const canApprove = user?.id === approval.userId

  async function submit(approved: boolean) {
    if (!canApprove || inFlight.current || submitted) return
    inFlight.current = true
    setSubmitting(true)
    try {
      await overlayAppClient.conversations.submitRunApproval({
        conversationId: approval.conversationId,
        agentRunId: approval.runId,
        token: approval.token,
        approved,
      })
      setSubmitted(true)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not submit approval.')
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  return <NativeAgentApprovalContent approval={approval} canApprove={canApprove}
    submitting={submitting} submitted={submitted} onSubmit={(approved) => void submit(approved)} />
}

export function NativeAgentApprovalContent({ approval, canApprove, submitting, submitted, onSubmit }: {
  approval: NativeAgentApproval
  canApprove: boolean
  submitting: boolean
  submitted: boolean
  onSubmit(approved: boolean): void
}) {
  return (
    <ToolApproval
      className="mt-2"
      requests={approval.requests.map((request) => ({ id: request.approvalId, toolName: request.toolName, input: request.input }))}
      disabled={submitting}
      status={submitted ? 'Decision sent' : canApprove ? undefined : 'Waiting for the person who started this run.'}
      onDecideAll={onSubmit}
    />
  )
}
