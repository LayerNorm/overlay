import 'server-only'

import type { NextRequest } from 'next/server'

export function isStrictSameOriginRequest(request: NextRequest): boolean {
  if (request.headers.get('origin') !== request.nextUrl.origin) return false

  const secFetchSite = request.headers.get('sec-fetch-site')
  return secFetchSite === null || secFetchSite.toLowerCase() === 'same-origin'
}
