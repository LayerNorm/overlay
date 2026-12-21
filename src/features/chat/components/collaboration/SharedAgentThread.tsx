'use client'

import { useCallback, type ReactNode } from 'react'
import { useMutation } from 'convex/react'
import { Lock, UsersRound } from 'lucide-react'
import { toast } from '@overlay/ui/primitives'
import type { ConversationParticipant } from '@overlay/workspace-contracts'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'

/**
 * Who can read an agent thread, from the room state: the workspace for a shared agent thread (a Workspace agent's,
 * which members read and join by replying), or only the people in it (internal/develop/agent-thread-ui.md).
 */
export type AgentThreadAudience =
  | { kind: 'workspace'; workspaceName: string; startedByPrincipalId: string | null }
  | { kind: 'participants' }

type Person = { principalId: string; displayName: string; principalType: string }

/** The header's quiet line saying who can read an agent thread; any other room keeps its usual line (`fallback`). */
export function AgentThreadAudienceLabel({ audience, participants, fallback, iconOnly = false }: {
  audience: AgentThreadAudience | null
  participants: readonly Person[]
  fallback: ReactNode
  /** Only the icon, with the words as its tooltip; nothing for a thread only the viewer reads. */
  iconOnly?: boolean
}) {
  if (!audience) return <>{fallback}</>
  const shared = audience.kind === 'workspace'
  const Icon = shared ? UsersRound : Lock
  const people = participants.filter((participant) => participant.principalType === 'human').length
  const label = shared ? `Everyone in ${audience.workspaceName}` : people > 1 ? 'People in this thread' : 'Only you'
  if (iconOnly) {
    if (!shared && people <= 1) return null
    return (
      <span className="inline-flex" title={shared ? `${label} can read this thread. Replying joins it.` : label}>
        <UsersRound size={13} strokeWidth={1.75} aria-hidden />
        <span className="sr-only">{label}</span>
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1" title={shared ? 'Anyone in the workspace can read this thread. Replying joins it.' : undefined}>
      <Icon size={12} strokeWidth={1.75} aria-hidden />
      {label}
    </span>
  )
}

/** At the end of someone's shared thread you are reading but have not joined: who started it, and that replying joins. */
export function SharedThreadJoinNote({ audience, ready, joined, participants }: {
  audience: AgentThreadAudience | null
  ready: boolean
  joined: boolean
  participants: readonly Person[]
}) {
  if (audience?.kind !== 'workspace' || !ready || joined) return null
  const starter = participants.find((participant) => participant.principalId === audience.startedByPrincipalId)
  return (
    <p className="py-2 text-center text-xs text-(--muted-light)">
      {starter ? `${starter.displayName} started this thread.` : 'Someone in the workspace started this thread.'} Reply to join it.
    </p>
  )
}

/** Leaves a shared thread: you stop getting its notifications and can still read it. */
export function useLeaveSharedThread(participant: ConversationParticipant | undefined) {
  const remove = useMutation(api.collaboration.rooms.removeParticipant)
  return useCallback(() => {
    if (!participant) return
    void remove({
      workspaceId: participant.workspaceId,
      conversationId: participant.conversationId as Id<'conversations'>,
      principalId: participant.principalId,
    }).then(
      () => toast.success('You left this thread. You can still read it; reply to join again.'),
      (error: unknown) => toast.error(error instanceof Error ? error.message : 'Could not leave the thread.'),
    )
  }, [participant, remove])
}
