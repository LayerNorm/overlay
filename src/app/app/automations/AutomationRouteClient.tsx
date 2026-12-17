'use client'

import { useSearchParams } from 'next/navigation'
import { ChatRouteClient } from '../_components/ClientSessionRoutes'
import { EventAutomation } from '@/features/automations/components/EventAutomation'

export function AutomationRouteClient() {
  const params = useSearchParams()
  const id = params.get('eventId')
  return id && params.get('scope') !== 'workspace'
    ? <EventAutomation key={id} id={id} />
    : <ChatRouteClient mode="automate" />
}
