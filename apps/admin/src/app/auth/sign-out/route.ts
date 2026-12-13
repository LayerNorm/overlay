import { NextResponse, type NextRequest } from 'next/server'

import { isStrictSameOriginRequest } from '@/server/request-origin'
import { clearSessionCookie } from '@/server/session'

export async function POST(request: NextRequest) {
  if (!isStrictSameOriginRequest(request)) {
    return NextResponse.json(
      { error: 'Forbidden origin' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const response = new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  response.headers.append('Set-Cookie', clearSessionCookie())
  return response
}
