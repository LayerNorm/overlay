'use client'

import { usePathname } from 'next/navigation'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import { cleanVercelEvent } from '@/shared/security/analytics-privacy'
import { routeForTelemetry } from '@/shared/security/safe-url'

/** Set by Vercel at build time. The `/next` components read these themselves; the `/react` ones take them as props. */
const deployment = {
  basePath: process.env.NEXT_PUBLIC_VERCEL_OBSERVABILITY_BASEPATH,
  configString: process.env.NEXT_PUBLIC_VERCEL_OBSERVABILITY_CLIENT_CONFIG,
}

/**
 * Vercel Web Analytics and Speed Insights without IDs. `beforeSend` cleans the address, but can't change the separate
 * route field. The `/next` components fill that in from the address, so workspace addresses put the workspace in it.
 */
export function VercelInsights() {
  const pathname = usePathname()
  const route = pathname ? routeForTelemetry(pathname) : null
  return (
    <>
      <Analytics framework="next" {...deployment} route={route} path={pathname} beforeSend={cleanVercelEvent} />
      <SpeedInsights framework="next" {...deployment} route={route} beforeSend={cleanVercelEvent} />
    </>
  )
}
