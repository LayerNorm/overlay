'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ByokConnectionRow } from '@/shared/ai/gateway/byok-model-conversion'
import { OPENCODE_SUBSCRIPTION_OPTION } from './OpenCodeSubscriptionPanel'
import { subscriptionRequest, type SubscriptionAvailability } from './subscription-connection-client'

/** The AI plans this workspace can still connect, once it is known which ones are on offer. */
export function useProviderOptions(workspaceId: string, connected: readonly Pick<ByokConnectionRow, 'providerId'>[]) {
  const [availability, setAvailability] = useState<SubscriptionAvailability | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    void subscriptionRequest<SubscriptionAvailability>(undefined, { workspaceId, signal: abort.signal })
      .then(setAvailability, () => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [workspaceId, attempt])
  const retry = useCallback(() => {
    setFailed(false)
    setAvailability(null)
    setAttempt((value) => value + 1)
  }, [])
  const options = [...(availability?.available ? availability.providers.filter((provider) => provider.enabled) : []), OPENCODE_SUBSCRIPTION_OPTION]
    .filter((provider) => !connected.some((item) => item.providerId === `subscription:${provider.id}`))
  return { options, checking: !availability && !failed, unavailable: failed || availability?.available === false, retry }
}
