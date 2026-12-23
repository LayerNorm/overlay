'use client'

import type { ComponentProps, ReactNode } from 'react'
import { AppScreenHeader } from '@overlay/modules-react/shell'
import { AgentThreadHeader, type AgentPanelControl } from './AgentThreadHeader'
import { SlackThreadOriginButton, SlackThreadOriginLabel, type SlackThreadOriginValue } from './SlackThreadOrigin'
import { AgentThreadAudienceLabel } from './collaboration/SharedAgentThread'

export function roomHeaderPresentation({
  guided,
  headerAgent,
  title,
  conversationTitle,
  leading,
}: {
  guided: boolean
  headerAgent: { name: string } | null | undefined
  title: string
  conversationTitle: string | null | undefined
  leading: ReactNode
}) {
  const activeTitle = headerAgent ? conversationTitle || title : title
  return {
    title: guided ? 'Overlay' : activeTitle,
    breadcrumbs: headerAgent ? [{ label: headerAgent.name, leading }] : undefined,
    leading: headerAgent ? undefined : leading,
  }
}

function roomSubtitle(guided: boolean, participants: number, online: number) {
  if (guided) return 'Your chief of staff'
  if (participants > 2) return `${participants} people`
  return online > 0 ? 'Online' : undefined
}

/** A conversation's header: an agent thread's floats over the transcript, any other room has the usual row. */
export function RoomHeader({ agentPanel, header, guidedActions, audience, participants, slackOrigin, online, working, syncing, actions }: {
  agentPanel?: AgentPanelControl
  header: ReturnType<typeof roomHeaderPresentation>
  /** A guided room's own actions, or null for none; undefined in any other room. */
  guidedActions?: ReactNode
  audience: ComponentProps<typeof AgentThreadAudienceLabel>['audience']
  participants: ComponentProps<typeof AgentThreadAudienceLabel>['participants']
  slackOrigin: SlackThreadOriginValue | null
  online: number
  working: boolean
  syncing: boolean
  actions: ReactNode
}) {
  if (agentPanel) {
    return (
      <AgentThreadHeader {...agentPanel} title={header.title} working={working} syncing={syncing}
        actions={slackOrigin ? <><SlackThreadOriginButton origin={slackOrigin} />{actions}</> : actions}
        note={<AgentThreadAudienceLabel audience={audience} participants={participants} fallback={null} iconOnly />} />
    )
  }
  const guided = guidedActions !== undefined
  return (
    <AppScreenHeader
      title={header.title}
      breadcrumbs={header.breadcrumbs}
      metadata={slackOrigin ? <SlackThreadOriginLabel origin={slackOrigin} />
        : <AgentThreadAudienceLabel audience={audience} participants={participants} fallback={roomSubtitle(guided, participants.length, online)} />}
      icon={header.leading}
      float
      actions={guided ? guidedActions : actions}
    />
  )
}
