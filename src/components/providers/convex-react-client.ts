'use client'

import { ConvexReactClient } from 'convex/react'
import { resolveConvexUrl } from '@/shared/database/convex-url'

const convexUrl = resolveConvexUrl()

export const convexReactClientEnabled = Boolean(convexUrl)

/**
 * `initialAuthTokenReuse`: once Convex accepts the first token it keeps it and refreshes shortly before it expires,
 * instead of immediately forcing a fresh one (a WorkOS session refresh plus a second token request on every load,
 * which held up the first live queries). An expired token is still rejected and replaced as before.
 */
export function createConvexReactClient() {
  return convexUrl ? new ConvexReactClient(convexUrl, { initialAuthTokenReuse: true }) : null
}
