import React, { useMemo, useState } from 'react'
import { Pressable } from 'react-native'
import { useRouter } from 'expo-router'
import type { FunctionReturnType } from 'convex/server'
import { PROPOSAL_LABELS, proposalState, proposalSummary } from '../../../../src/shared/work/proposals'
import { useLiveResource } from '../../hooks/useLiveResource'
import { useTheme } from '../../hooks/useTheme'
import { api } from '../../services/convexClient'
import { WorkRow, WorkSteps } from '../chat/bubbles'
import { T } from '../shell/primitives'
import { WorkStatusIcon } from './WorkParts'

type Proposed = FunctionReturnType<typeof api.work.browse.proposalsForConversation>[number]

/** The tasks agents suggested in a thread, by the reply that suggested them. */
export function useThreadProposals(workspaceId: string | null, conversationId: string): ReadonlyMap<string, readonly Proposed[]> {
  const { data } = useLiveResource(api.work.browse.proposalsForConversation, workspaceId ? { workspaceId, conversationId } : null)
  return useMemo(() => {
    const byReply = new Map<string, Proposed[]>()
    for (const item of data ?? []) if (item.messageId) byReply.set(item.messageId, [...(byReply.get(item.messageId) ?? []), item])
    return byReply
  }, [data])
}

/** What one reply suggested, open while any still waits for a yes. Each opens in Work, where you answer it. */
export function ThreadProposals({ items }: { items: readonly Proposed[] }) {
  const { theme } = useTheme()
  const router = useRouter()
  const [chosen, setOpen] = useState<boolean | null>(null)
  const open = chosen ?? items.some((item) => proposalState(item) === 'waiting')
  return (
    <>
      <WorkRow label={proposalSummary(items)} expanded={open} onToggle={() => setOpen(!open)} theme={theme} />
      <WorkSteps open={open} theme={theme}>
        {items.map((item) => {
          const state = PROPOSAL_LABELS[proposalState(item)]
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}, ${state}`}
              onPress={() => router.push({ pathname: '/work/[id]', params: { id: item.id } })}
              style={({ pressed }) => ({ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 9, opacity: pressed ? 0.6 : 1 })}
            >
              <WorkStatusIcon status={item.status} theme={theme} size={17} />
              <T numberOfLines={1} style={{ flexShrink: 1, color: theme.foreground, fontSize: 15 }}>{item.title}</T>
              <T style={{ color: theme.muted, fontSize: 13.5 }}>{state}</T>
            </Pressable>
          )
        })}
      </WorkSteps>
    </>
  )
}
