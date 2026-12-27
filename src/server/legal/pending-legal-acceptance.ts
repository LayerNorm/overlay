import 'server-only'

import type { NextResponse } from 'next/server'
import type { LegalAcceptancePayload } from '@/shared/legal/legal-documents'
import { isCurrentLegalAcceptance } from '@/shared/legal/legal-documents'

export const PENDING_LEGAL_ACCEPTANCE_COOKIE = 'overlay_legal_acceptance_pending'

function encodePendingLegalAcceptance(acceptance: LegalAcceptancePayload): string {
  return `${acceptance.termsVersion}.${acceptance.privacyVersion}`
}

export function decodePendingLegalAcceptance(value: string | null | undefined): LegalAcceptancePayload | null {
  if (!value) return null
  const [termsVersion, privacyVersion, extra] = value.split('.')
  if (extra !== undefined) return null
  const candidate = { acceptedLegalTerms: true, termsVersion, privacyVersion }
  return isCurrentLegalAcceptance(candidate) ? candidate : null
}

/** Kept until the first session read records it, which covers a sign-in that finishes on another request. */
export function setPendingLegalAcceptance(response: NextResponse, acceptance: LegalAcceptancePayload): void {
  response.cookies.set(PENDING_LEGAL_ACCEPTANCE_COOKIE, encodePendingLegalAcceptance(acceptance), {
    httpOnly: true,
    maxAge: 10 * 60,
    path: '/',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  })
}
