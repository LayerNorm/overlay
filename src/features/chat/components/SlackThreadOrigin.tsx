'use client'

import { MessageSquareMore } from 'lucide-react'
import { useConvexAuth, useQuery } from 'convex/react'
import { Button } from '@overlay/ui/primitives'
import { FLOATING_BUTTON } from '@/components/layout/FloatingBar'
import { SlackMark } from '@/components/brand/AppMarks'
import { isPrivateThreadId } from '@/shared/agents/private-threads'
import { api } from '../../../../convex/_generated/api'

export type SlackThreadOriginValue = { platform: 'teams' | 'slack'; kind: 'channel' | 'dm'; channelName: string | null; openUrl: string }

/** Where a thread that started in Slack came from, for its header (internal/develop/slack-integration.md). */
export function useSlackThreadOrigin(conversationId: string | null | undefined): SlackThreadOriginValue | null {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const ready = Boolean(conversationId && !isPrivateThreadId(conversationId) && isAuthenticated && !isLoading)
  return useQuery(api.integrations.slack.threadOrigin, ready ? { conversationId: conversationId! } : 'skip') ?? null
}

const originName = ({ platform, kind, channelName }: SlackThreadOriginValue) => (
  platform === 'teams' ? (kind === 'dm' ? 'Your Teams chat' : 'Teams channel') : kind === 'dm' ? 'Your Slack DM' : channelName ? '#' + channelName.replace(/^#/, '') : 'Slack'
)

/** The same in a floating header: a round button that opens the thread in Slack. */
export function SlackThreadOriginButton({ origin }: { origin: SlackThreadOriginValue }) {
  const label = `From ${originName(origin)}. Open in ${origin.platform === 'teams' ? 'Teams' : 'Slack'}`
  return (
    <Button asChild variant="ghost" className={FLOATING_BUTTON}>
      <a href={origin.openUrl} target="_blank" rel="noreferrer" aria-label={label} title={label}>{origin.platform === 'teams' ? <MessageSquareMore size={14} /> : <SlackMark size={14} />}</a>
    </Button>
  )
}

export function SlackThreadOriginLabel({ origin }: { origin: SlackThreadOriginValue }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {origin.platform === 'teams' ? <MessageSquareMore size={11} /> : <SlackMark size={11} />}
      {originName(origin)}
      <span aria-hidden>·</span>
      <a href={origin.openUrl} target="_blank" rel="noreferrer" className="hover:text-(--foreground) hover:underline">Open in {origin.platform === 'teams' ? 'Teams' : 'Slack'}</a>
    </span>
  )
}
